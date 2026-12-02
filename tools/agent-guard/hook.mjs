#!/usr/bin/env node
/** git hook 入口：node tools/agent-guard/hook.mjs <pre-commit|pre-push> [remote] */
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
  // shell pipe 串流，避免 spawnSync 預設 1MiB maxBuffer
  mkdirSync(dest, { recursive: true });
  const r = spawnSync(
    'sh',
    ['-c', 'git archive "$1" | tar -x -C "$2"', 'sh', treeIsh, dest],
    { cwd, encoding: 'utf8' },
  );
  if (r.status !== 0) {
    const detail =
      (r.stderr && String(r.stderr).trim()) ||
      r.error?.code ||
      r.error?.message ||
      `exit ${r.status}`;
    die(2, `無法匯出 ${treeIsh}：${detail}`);
  }
}

function exportIndex(cwd, dest) {
  mkdirSync(dest, { recursive: true });
  const prefix = dest.endsWith('/') ? dest : `${dest}/`;
  const r = git(['checkout-index', '-a', '-f', `--prefix=${prefix}`], { cwd });
  if (r.status !== 0) {
    const detail =
      (r.stderr && String(r.stderr).trim()) ||
      r.error?.code ||
      r.error?.message ||
      `exit ${r.status}`;
    die(2, `無法匯出 index：${detail}`);
  }
}

function guardPath(cwd) {
  const guard = join(cwd, 'tools/guard/guard.mjs');
  if (!existsSync(guard)) die(2, '找不到 tools/guard/guard.mjs，無法執行守門');
  return guard;
}

function runGuard(cwd, headDir, baseDir, branch, changedFile) {
  const guard = guardPath(cwd);
  const args =
    baseDir == null
      ? [guard, headDir]
      : [guard, headDir, '--base', baseDir, '--branch', branch, '--changed', changedFile];
  const r = spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.stdout) process.stdout.write(r.stdout);
  return r.status == null ? 2 : r.status;
}

/** @returns {string|null} base sha，或 null 表示只檢查 head */
function resolvePushBase(cwd, localSha, remoteSha, remote = 'origin') {
  if (remoteSha && !/^0+$/.test(remoteSha)) {
    const mb = git(['merge-base', localSha, remoteSha], { cwd });
    if (mb.status !== 0) die(1, '無法計算 merge-base');
    return mb.stdout.trim();
  }
  const preferred = [
    `refs/remotes/${remote}/HEAD`,
    `refs/remotes/${remote}/main`,
    `${remote}/main`,
    `refs/remotes/${remote}/master`,
    `${remote}/master`,
  ];
  for (const ref of preferred) {
    const r = git(['rev-parse', '--verify', ref], { cwd });
    if (r.status !== 0) continue;
    const tip = r.stdout.trim();
    const mb = git(['merge-base', localSha, tip], { cwd });
    if (mb.status === 0) return mb.stdout.trim();
  }
  const list = git(
    ['for-each-ref', '--format=%(objectname) %(refname)', `refs/remotes/${remote}/`],
    { cwd },
  );
  let bestSha = null;
  let bestCount = -1;
  if (list.status === 0) {
    for (const line of list.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
      const [tip, ref] = line.split(/\s+/, 2);
      if (!tip || !ref || ref.endsWith('/HEAD')) continue;
      const mb = git(['merge-base', localSha, tip], { cwd });
      if (mb.status !== 0) continue;
      const base = mb.stdout.trim();
      const count = git(['rev-list', '--count', `${base}..${localSha}`], { cwd });
      const n = count.status === 0 ? Number(count.stdout.trim()) : -1;
      if (n > bestCount) {
        bestCount = n;
        bestSha = base;
      }
    }
  }
  if (bestSha) return bestSha;
  const parent = git(['rev-parse', `${localSha}^`], { cwd });
  if (parent.status === 0) return parent.stdout.trim();
  return null;
}

function preCommit(cwd) {
  const headCheck = git(['rev-parse', '--verify', 'HEAD'], { cwd });
  if (headCheck.status !== 0) {
    die(
      2,
      '尚無 HEAD（首次 commit）。agent-guard 需要 base 樹，已中止，不會靜默放行。',
    );
  }
  const branch =
    git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd }).stdout.trim() || 'HEAD';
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

function prePush(cwd, remote = 'origin') {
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
    : [
        {
          localRef: 'HEAD',
          localSha: git(['rev-parse', 'HEAD'], { cwd }).stdout.trim(),
          remoteSha: null,
        },
      ];

  for (const job of jobs) {
    if (!job.localSha || /^0+$/.test(job.localSha)) continue;
    const baseSha = resolvePushBase(cwd, job.localSha, job.remoteSha, remote);
    const branch =
      git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd }).stdout.trim() ||
      job.localRef.replace(/^refs\/heads\//, '');
    const tmp = mkdtempSync(join(tmpdir(), 'agent-guard-push-'));
    let code = 0;
    try {
      const headDir = join(tmp, 'head');
      exportTree(cwd, job.localSha, headDir);
      if (baseSha == null) {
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
const remoteArg = process.argv[3] || 'origin';
const cwd = absGit(process.cwd(), '--show-toplevel') || process.cwd();
if (phase === 'pre-commit') preCommit(cwd);
else if (phase === 'pre-push') prePush(cwd, remoteArg);
else die(2, `未知 hook 階段: ${phase || '(無)'}`);
