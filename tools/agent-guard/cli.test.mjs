/** CLI contract for tools/agent-guard/cli.mjs（node --test） */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, 'cli.mjs');
const HOOK_SRC = join(HERE, 'hook.mjs');
const GUARD = join(HERE, '../guard/guard.mjs');

function installTooling(repo) {
  mkdirSync(join(repo, 'tools/agent-guard'), { recursive: true });
  mkdirSync(join(repo, 'tools/guard'), { recursive: true });
  cpSync(HOOK_SRC, join(repo, 'tools/agent-guard/hook.mjs'));
  cpSync(GUARD, join(repo, 'tools/guard/guard.mjs'));
}
const temps = [];
test.after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function tmp(prefix = 'agent-guard-') {
  const d = mkdtempSync(join(tmpdir(), prefix));
  temps.push(d);
  return d;
}

function git(cwd, args, env) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', env });
}

function initRepo() {
  const dir = tmp();
  assert.equal(git(dir, ['init']).status, 0);
  return dir;
}

function commitFile(repo) {
  writeFileSync(join(repo, 'f.txt'), 'x\n');
  assert.equal(git(repo, ['add', 'f.txt']).status, 0);
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
  };
  assert.equal(git(repo, ['commit', '-m', 'i'], env).status, 0);
}

function runCli(cwd, args = [], env = process.env) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    env,
  });
}

function realGitPath() {
  const which = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' });
  assert.equal(which.status, 0, which.stderr);
  return which.stdout.trim();
}

function fakeGitEnvThatEchoesPathFormat() {
  const bin = tmp('fake-git-');
  const real = realGitPath();
  const script = join(bin, 'git');
  writeFileSync(
    script,
    `#!/bin/sh
for a in "$@"; do
  case "$a" in
    --path-format|--path-format=*)
      printf '%s\\n' '--path-format=absolute'
      exit 0
      ;;
  esac
done
exec "${real}" "$@"
`,
  );
  spawnSync('chmod', ['755', script]);
  return { ...process.env, PATH: `${bin}:${process.env.PATH}` };
}

function commonDir(cwd) {
  const r = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

function statePath(cwd) {
  return join(commonDir(cwd), 'agent-guard', 'state.json');
}

function hash(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

function out(r) {
  return `${r.stdout ?? ''}${r.stderr ?? ''}`;
}

function findStateFiles(root) {
  const found = [];
  const stack = [root];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = join(cur, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.name === 'state.json') found.push(p);
    }
  }
  return found;
}

function assertUsage(r) {
  assert.match(out(r), /usage|用法|setup|doctor|uninstall|init/i);
}

test('no args → exit 2 and usage', () => {
  const r = runCli(initRepo(), []);
  assert.equal(r.status, 2);
  assertUsage(r);
});

test('unknown subcommand → exit 2 and usage', () => {
  const r = runCli(initRepo(), ['not-a-command']);
  assert.equal(r.status, 2);
  assertUsage(r);
});

test('--help → exit 0 and usage', () => {
  const r = runCli(initRepo(), ['--help']);
  assert.equal(r.status, 0);
  assertUsage(r);
});

test('-h → exit 0 and usage', () => {
  const r = runCli(initRepo(), ['-h']);
  assert.equal(r.status, 0);
  assertUsage(r);
});

test('doctor when uninstalled → exit 1 and 未安裝', () => {
  const r = runCli(initRepo(), ['doctor']);
  assert.equal(r.status, 1);
  assert.match(out(r), /未安裝/);
  assert.match(out(r), /setup/);
});

test('setup then doctor → exit 0; state.json shape', () => {
  const repo = initRepo();
  installTooling(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  const path = statePath(repo);
  assert.ok(existsSync(path));
  const state = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(state.version, 1);
  assert.equal(state.hooksPathOriginal, null);
  assert.deepEqual(state.selectedTools, []);
  assert.equal(state.lastDoctor, null);
  assert.equal(runCli(repo, ['doctor']).status, 0);
});

test('setup twice → both exit 0; state hash unchanged', () => {
  const repo = initRepo();
  assert.equal(runCli(repo, ['setup']).status, 0);
  const path = statePath(repo);
  const h1 = hash(path);
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.equal(hash(path), h1);
});

test('setup outside git → exit 1', () => {
  const r = runCli(tmp('nongit-'), ['setup']);
  assert.equal(r.status, 1);
  assert.match(out(r), /git|儲存庫|倉庫|目錄/i);
});

test('uninstall when not installed → exit 0 and 未安裝，無需移除', () => {
  const r = runCli(initRepo(), ['uninstall']);
  assert.equal(r.status, 0);
  assert.match(out(r), /未安裝，無需移除/);
});

test('setup → uninstall → doctor → 未安裝 exit 1', () => {
  const repo = initRepo();
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.ok(!existsSync(join(commonDir(repo), 'agent-guard')));
  const doctor = runCli(repo, ['doctor']);
  assert.equal(doctor.status, 1);
  assert.match(out(doctor), /未安裝/);
});

test('init → exit 2 and 尚未實作', () => {
  const r = runCli(initRepo(), ['init']);
  assert.equal(r.status, 2);
  assert.match(out(r), /尚未實作/);
});

test('doctor with corrupt state.json → red reason, no throw, non-zero', () => {
  const repo = initRepo();
  assert.equal(runCli(repo, ['setup']).status, 0);
  writeFileSync(statePath(repo), '{not-json', 'utf8');
  const r = runCli(repo, ['doctor']);
  assert.notEqual(r.status, 0);
  assert.notEqual(r.status, null);
  assert.ok(!r.error);
  assert.match(out(r), /red|紅|無效|損毀|JSON|解析|格式/i);
});

test('setup from subdirectory writes into real .git/agent-guard', () => {
  const repo = initRepo();
  installTooling(repo);
  commitFile(repo);
  mkdirSync(join(repo, 'sub'));
  assert.equal(runCli(join(repo, 'sub'), ['setup']).status, 0);
  const expected = join(repo, '.git', 'agent-guard', 'state.json');
  assert.ok(existsSync(expected));
  assert.deepEqual(findStateFiles(repo), [expected]);
  assert.equal(runCli(repo, ['doctor']).status, 0);
});

test('setup in linked worktree writes into git-common-dir', () => {
  const repo = initRepo();
  commitFile(repo);
  const wt = join(repo, 'wt2');
  assert.equal(git(repo, ['worktree', 'add', wt, '-b', 'wtb']).status, 0);
  assert.equal(runCli(wt, ['setup']).status, 0);
  const expected = join(commonDir(wt), 'agent-guard', 'state.json');
  assert.ok(existsSync(expected));
  assert.equal(expected, join(commonDir(repo), 'agent-guard', 'state.json'));
  assert.deepEqual(
    findStateFiles(wt).filter((p) => !p.startsWith(commonDir(repo))),
    [],
  );
});

test('setup with corrupt state.json → exit 2, no overwrite, 狀態檔損毀', () => {
  const repo = initRepo();
  assert.equal(runCli(repo, ['setup']).status, 0);
  const path = statePath(repo);
  const bad = '{not-json';
  writeFileSync(path, bad, 'utf8');
  const r = runCli(repo, ['setup']);
  assert.equal(r.status, 2);
  assert.match(out(r), /狀態檔損毀/);
  assert.equal(readFileSync(path, 'utf8'), bad);
});

test('doctor with wrong-shaped state.json → exit 1 and 狀態檔格式不符', () => {
  const repo = initRepo();
  assert.equal(runCli(repo, ['setup']).status, 0);
  const path = statePath(repo);
  for (const body of ['{}', '[]']) {
    writeFileSync(path, body, 'utf8');
    const r = runCli(repo, ['doctor']);
    assert.equal(r.status, 1, body);
    assert.match(out(r), /狀態檔格式不符/);
  }
});

test('setup when state.json is a directory → exit 2, message, no stack', () => {
  const repo = initRepo();
  const dir = join(commonDir(repo), 'agent-guard');
  mkdirSync(join(dir, 'state.json'), { recursive: true });
  const r = runCli(repo, ['setup']);
  assert.equal(r.status, 2);
  assert.match(out(r), /狀態檔|目錄|資料夾/);
  assert.ok(!/at\s+\S+\s*\(/.test(out(r)));
  assert.ok(statSync(join(dir, 'state.json')).isDirectory());
});

test('setup with old git echoing --path-format → exit 2, write nothing', () => {
  const repo = initRepo();
  const env = fakeGitEnvThatEchoesPathFormat();
  const r = runCli(repo, ['setup'], env);
  assert.equal(r.status, 2);
  assert.match(out(r), /git|版本|path-format|絕對路徑/i);
  assert.equal(findStateFiles(repo).length, 0);
  assert.ok(!existsSync(join(repo, '.git', 'agent-guard')));
});
