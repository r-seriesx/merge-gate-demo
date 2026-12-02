#!/usr/bin/env node
/** git hook 入口：node tools/agent-guard/hook.mjs <pre-commit|pre-push> */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

function die(code, msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(code);
}

function git(args, opts = {}) {
  return spawnSync('git', args, { encoding: 'utf8', ...opts });
}

function absGit(cwd, ...flags) {
  const r = git(['rev-parse', '--path-format=absolute', ...flags], { cwd });
  if (r.status !== 0) return null;
  const lines = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length !== 1 || !isAbsolute(lines[0])) return null;
  return lines[0];
}

function exportTree(cwd, treeIsh, dest) {
  mkdirSync(dest, { recursive: true });
  const arch = spawnSync('git', ['archive', treeIsh], { cwd, encoding: 'buffer' });
  if (arch.status !== 0) {
    die(2, `無法匯出 ${treeIsh}：${arch.stderr?.toString?.() || arch.stderr || ''}`);
  }
  const tar = spawnSync('tar', ['-x', '-C', dest], { input: arch.stdout });
  if (tar.status !== 0) die(2, '無法解開 git archive');
}

function exportIndex(cwd, dest) {
  mkdirSync(dest, { recursive: true });
  const prefix = dest.endsWith('/') ? dest : `${dest}/`;
  const r = git(['checkout-index', '-a', '-f', `--prefix=${prefix}`], { cwd });
  if (r.status !== 0) die(2, `無法匯出 index：${r.stderr}`);
}

function guardPath(cwd) {
  const guard = join(cwd, 'tools/guard/guard.mjs');
  if (!existsSync(guard)) die(2, '找不到 tools/guard/guard.mjs，無法執行守門');
  return guard;
}

function runGuard(cwd, headDir, baseDir, branch, changedFile) {
  const guard = guardPath(cwd);
  const args = baseDir == null
    ? [guard, headDir]
    : [guard, headDir, '--base', baseDir, '--branch', branch, '--changed', changedFile];
  const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.stdout) process.stdout.write(r.stdout);
  return r.status == null ? 2 : r.status;
}

function resolveRemoteDefault(cwd) {
  for (const ref of [
    'refs/remotes/origin/HEAD',
    'refs/remotes/origin/main',
    'origin/main',
    'refs/remotes/origin/master',
    'origin/master',
  ]) {
    const r = git(['rev-parse', '--verify', ref], { cwd });
    if (r.status === 0) return r.stdout.trim();
  }
  return null;
}

/** @returns {string|null} base sha，或 null 表示只檢查 head */
function resolvePushBase(cwd, localSha, remoteSha) {
  if (remoteSha && !/^0+$/.test(remoteSha)) {
    const mb = git(['merge-base', localSha, remoteSha], { cwd });
    if (mb.status !== 0) die(1, `無法計算 merge-base`);
    return mb.stdout.trim();
  }
  const remoteDef = resolveRemoteDefault(cwd);
  if (remoteDef) {
    const mb = git(['merge-base', localSha, remoteDef], { cwd });
    if (mb.status === 0) return mb.stdout.trim();
  }
  const parent = git(['rev-parse', `${localSha}^`], { cwd });
  if (parent.status === 0) return parent.stdout.trim();
  return null;
}

function preCommit(cwd) {
  const headCheck = git(['rev-parse', '--verify', 'HEAD'], { cwd });
  if (headCheck.status !== 0) {
    die(2, '尚無 HEAD（首次 commit）。agent-guard 需要 base 樹，已中止，不會靜默放行。');
  }
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd }).stdout.trim() || 'HEAD';
  const tmp = mkdtempSync(join(tmpdir(), 'agent-guard-hook-'));
  let code = 2;
  try {
    const headDir = join(tmp, 'head');
    const baseDir = join(tmp, 'base');
    const changed = join(tmp, 'changed.txt');
    exportIndex(cwd, headDir);
    exportTree(cwd, 'HEAD', baseDir);
    const diff = git(['diff', '--cached', '--name-only'], { cwd });
    writeFileSync(changed, diff.stdout || '');
    code = runGuard(cwd, headDir, baseDir, branch, changed);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  process.exit(code);
}

function prePush(cwd) {
  guardPath(cwd);
  const headCheck = git(['rev-parse', '--verify', 'HEAD'], { cwd });
  if (headCheck.status !== 0) {
    die(2, '尚無 HEAD。agent-guard pre-push 已中止，不會靜默放行。');
  }

  const stdin = readFileSync(0, 'utf8').trim();
  const lines = stdin ? stdin.split(/\r?\n/).filter(Boolean) : [];
  const jobs = lines.length
    ? lines.map((line) => {
        const [localRef, localSha, , remoteSha] = line.split(/\s+/);
        return { localRef, localSha, remoteSha };
      })
    : [{
        localRef: 'HEAD',
        localSha: git(['rev-parse', 'HEAD'], { cwd }).stdout.trim(),
        remoteSha: null,
      }];

  for (const job of jobs) {
    if (!job.localSha || /^0+$/.test(job.localSha)) continue;
    const baseSha = resolvePushBase(cwd, job.localSha, job.remoteSha);
    const branch =
      git(['name-rev', '--name-only', '--no-undefined', job.localSha], { cwd })
        .stdout.trim() ||
      job.localRef.replace(/^refs\/heads\//, '');
    const tmp = mkdtempSync(join(tmpdir(), 'agent-guard-push-'));
    let code = 0;
    try {
      const headDir = join(tmp, 'head');
      exportTree(cwd, job.localSha, headDir);
      if (baseSha == null) {
        // root commit：只跑 head（與 CI push main 一致），不帶 --base/--branch/--changed
        code = runGuard(cwd, headDir, null, null, null);
      } else {
        const baseDir = join(tmp, 'base');
        const changed = join(tmp, 'changed.txt');
        exportTree(cwd, baseSha, baseDir);
        const diff = git(['diff', '--name-only', baseSha, job.localSha], { cwd });
        writeFileSync(changed, diff.stdout || '');
        code = runGuard(cwd, headDir, baseDir, branch, changed);
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
    if (code !== 0) process.exit(code);
  }
  process.exit(0);
}

const phase = process.argv[2];
const cwd = absGit(process.cwd(), '--show-toplevel') || process.cwd();
if (phase === 'pre-commit') preCommit(cwd);
else if (phase === 'pre-push') prePush(cwd);
else die(2, `未知 hook 階段: ${phase || '(無)'}`);
