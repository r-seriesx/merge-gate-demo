/** C-2 硬化：大檔、doctor 行為、husky 位元、preexisting、突變等 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '../..');
const CLI = join(HERE, 'cli.mjs');
const HOOK_SRC = join(HERE, 'hook.mjs');
const GUARD = join(REPO, 'tools/guard/guard.mjs');
const LIVE_OK = join(REPO, 'testdata/contract/rule1-live-ok/head');
const LIVE_BAD = join(REPO, 'testdata/contract/rule1-missing-route/head');
const HOOKS_REL = 'tools/agent-guard/git-hooks';
const NATIVE_PRE = '#!/bin/sh\nnode tools/agent-guard/hook.mjs pre-commit\n';
const NATIVE_PUSH = '#!/bin/sh\nnode tools/agent-guard/hook.mjs pre-push "$1"\n';
const LINE_PRE = 'node tools/agent-guard/hook.mjs pre-commit';
const LINE_PUSH = 'node tools/agent-guard/hook.mjs pre-push "$1"';
const ZERO = '0'.repeat(40);

const temps = [];
test.after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function tmp(prefix = 'ag-hard-') {
  const d = mkdtempSync(join(tmpdir(), prefix));
  temps.push(d);
  return d;
}

function git(cwd, args, env = process.env) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', env });
}

function runCli(cwd, args = [], env = process.env) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    env,
    maxBuffer: 20 * 1024 * 1024,
  });
}

function runHook(cwd, phase, extraArgs = [], input = '') {
  const hook = join(cwd, 'tools/agent-guard/hook.mjs');
  return spawnSync(process.execPath, [hook, phase, ...extraArgs], {
    cwd,
    encoding: 'utf8',
    input,
    maxBuffer: 20 * 1024 * 1024,
  });
}

function out(r) {
  return `${r.stdout ?? ''}${r.stderr ?? ''}`;
}

function gitEnv(extra = {}) {
  return {
    ...process.env,
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
    ...extra,
  };
}

function initRepo() {
  const dir = tmp();
  assert.equal(git(dir, ['init']).status, 0);
  assert.equal(git(dir, ['config', 'user.email', 't@t']).status, 0);
  assert.equal(git(dir, ['config', 'user.name', 't']).status, 0);
  return dir;
}

function copyContract(repo, srcDir) {
  for (const name of ['features.json', 'release.json', 'src', 'tests']) {
    const from = join(srcDir, name);
    if (existsSync(from)) cpSync(from, join(repo, name), { recursive: true });
  }
}

function installTooling(repo) {
  mkdirSync(join(repo, 'tools/agent-guard'), { recursive: true });
  mkdirSync(join(repo, 'tools/guard'), { recursive: true });
  if (existsSync(HOOK_SRC)) cpSync(HOOK_SRC, join(repo, 'tools/agent-guard/hook.mjs'));
  cpSync(GUARD, join(repo, 'tools/guard/guard.mjs'));
}

function commitOk(repo, msg = 'ok') {
  copyContract(repo, LIVE_OK);
  assert.equal(git(repo, ['add', '-A']).status, 0);
  assert.equal(git(repo, ['commit', '-m', msg], gitEnv()).status, 0);
}

function readState(repo) {
  const common = git(repo, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]).stdout.trim();
  return JSON.parse(readFileSync(join(common, 'agent-guard', 'state.json'), 'utf8'));
}

function hooksPath(repo) {
  const r = git(repo, ['config', '--get', 'core.hooksPath']);
  return r.status === 0 ? r.stdout.replace(/\n$/, '') : null;
}

function silentDeleteIndex(repo) {
  writeFileSync(join(repo, 'features.json'), '[]\n');
  writeFileSync(join(repo, 'release.json'), readFileSync(join(LIVE_OK, 'release.json')));
  rmSync(join(repo, 'src'), { recursive: true, force: true });
  rmSync(join(repo, 'tests'), { recursive: true, force: true });
  mkdirSync(join(repo, 'src/routes'), { recursive: true });
  mkdirSync(join(repo, 'src/features'), { recursive: true });
  mkdirSync(join(repo, 'src/ui'), { recursive: true });
  mkdirSync(join(repo, 'tests'), { recursive: true });
  writeFileSync(join(repo, 'src/routes/index.js'), '// empty\n');
  assert.equal(git(repo, ['add', '-A']).status, 0);
}

test('1: 5MB tracked file — pre-commit/pre-push compliant pass, violation blocked', () => {
  assert.ok(existsSync(HOOK_SRC));
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo, 'base');
  writeFileSync(join(repo, 'big.bin'), Buffer.alloc(5 * 1024 * 1024, 7));
  for (let i = 0; i < 40; i++) {
    writeFileSync(join(repo, `small-${i}.txt`), `s${i}\n`);
  }
  assert.equal(git(repo, ['add', '-A']).status, 0);
  const pre = runHook(repo, 'pre-commit');
  assert.equal(pre.status, 0, out(pre));
  assert.doesNotMatch(out(pre), /無法匯出 HEAD：\s*$/);
  assert.equal(git(repo, ['commit', '-m', 'big-ok'], gitEnv()).status, 0);

  const tip = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  const parent = git(repo, ['rev-parse', 'HEAD^']).stdout.trim();
  const pushOk = runHook(
    repo,
    'pre-push',
    ['origin'],
    `refs/heads/main ${tip} refs/heads/main ${parent}\n`,
  );
  assert.equal(pushOk.status, 0, out(pushOk));

  for (const name of ['features.json', 'release.json', 'src', 'tests']) {
    rmSync(join(repo, name), { recursive: true, force: true });
  }
  copyContract(repo, LIVE_BAD);
  assert.equal(git(repo, ['add', '-A']).status, 0);
  const preBad = runHook(repo, 'pre-commit');
  assert.notEqual(preBad.status, 0);
  assert.match(preBad.stderr, /規則/);
});

test('2a: doctor red when native pre-commit replaced with exit 0', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  writeFileSync(join(repo, HOOKS_REL, 'pre-commit'), '#!/bin/sh\nexit 0\n', {
    mode: 0o755,
  });
  const r = runCli(repo, ['doctor']);
  assert.equal(r.status, 1, out(r));
  assert.match(out(r), /內容|不符|pre-commit|標準/);
});

test('2b: doctor red when native pre-commit empty', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  writeFileSync(join(repo, HOOKS_REL, 'pre-commit'), '', { mode: 0o755 });
  const r = runCli(repo, ['doctor']);
  assert.equal(r.status, 1, out(r));
  assert.match(out(r), /內容|不符|pre-commit|標準/);
});

test('2c: doctor red when native pre-commit only echo', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  writeFileSync(join(repo, HOOKS_REL, 'pre-commit'), '#!/bin/sh\necho hi\n', {
    mode: 0o755,
  });
  const r = runCli(repo, ['doctor']);
  assert.equal(r.status, 1, out(r));
  assert.match(out(r), /內容|不符|pre-commit|標準/);
});

test('2d: doctor red when native pre-commit call commented out', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  writeFileSync(
    join(repo, HOOKS_REL, 'pre-commit'),
    '#!/bin/sh\n# node tools/agent-guard/hook.mjs pre-commit\n',
    { mode: 0o755 },
  );
  const r = runCli(repo, ['doctor']);
  assert.equal(r.status, 1, out(r));
  assert.match(out(r), /內容|不符|pre-commit|標準/);
});

test('2e: doctor red when hook.mjs always exits 0 (behavior self-check)', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  writeFileSync(join(repo, 'tools/agent-guard/hook.mjs'), 'process.exit(0);\n');
  const r = runCli(repo, ['doctor']);
  assert.equal(r.status, 1, out(r));
  assert.match(out(r), /行為|自檢|違規|放行|非零/);
});

test('2f: doctor green after setup with intact hooks', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  const r = runCli(repo, ['doctor']);
  assert.equal(r.status, 0, out(r));
  assert.match(out(r), /行為|自檢/);
});

test('3: preexisting our hooksPath — uninstall does not unset', () => {
  const repo = initRepo();
  installTooling(repo);
  // 用絕對路徑預設，uninstall 若誤 set 成相對路徑或 unset 都會被抓到
  const absHooks = join(repo, HOOKS_REL);
  mkdirSync(absHooks, { recursive: true });
  assert.equal(git(repo, ['config', '--local', 'core.hooksPath', absHooks]).status, 0);
  assert.equal(runCli(repo, ['setup']).status, 0);
  const st = readState(repo);
  assert.equal(st.preexisting, true);
  const cfgBefore = readFileSync(join(repo, '.git', 'config'));
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.equal(hooksPath(repo), absHooks);
  assert.deepEqual(readFileSync(join(repo, '.git', 'config')), cfgBefore);
});

test('3b: suffix-alike foreign path is not treated as ours', () => {
  const repo = initRepo();
  installTooling(repo);
  const foreign = join(repo, 'vendor', HOOKS_REL);
  mkdirSync(foreign, { recursive: true });
  writeFileSync(join(foreign, 'pre-commit'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  assert.equal(
    git(repo, ['config', '--local', 'core.hooksPath', foreign]).status,
    0,
  );
  const r = runCli(repo, ['setup']);
  assert.equal(r.status, 1, out(r));
  assert.match(out(r), /其他|停止|hooksPath/);
  assert.equal(hooksPath(repo), foreign);
  assert.ok(!existsSync(join(repo, '.git', 'agent-guard', 'state.json')));
});

test('4a: husky file missing — setup creates, uninstall deletes', () => {
  const repo = initRepo();
  installTooling(repo);
  mkdirSync(join(repo, '.husky'), { recursive: true });
  assert.equal(git(repo, ['config', 'core.hooksPath', '.husky']).status, 0);
  assert.ok(!existsSync(join(repo, '.husky', 'pre-commit')));
  assert.ok(!existsSync(join(repo, '.husky', 'pre-push')));
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.ok(existsSync(join(repo, '.husky', 'pre-commit')));
  assert.ok(statSync(join(repo, '.husky', 'pre-commit')).mode & 0o111);
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.ok(!existsSync(join(repo, '.husky', 'pre-commit')));
  assert.ok(!existsSync(join(repo, '.husky', 'pre-push')));
});

test('4b: husky no trailing newline — byte-identical restore', () => {
  const repo = initRepo();
  installTooling(repo);
  mkdirSync(join(repo, '.husky'), { recursive: true });
  const original = Buffer.from('#!/bin/sh\necho keep', 'utf8'); // no trailing NL
  writeFileSync(join(repo, '.husky', 'pre-commit'), original);
  writeFileSync(join(repo, '.husky', 'pre-push'), Buffer.from('#!/bin/sh\necho keep', 'utf8'));
  chmodSync(join(repo, '.husky', 'pre-commit'), 0o755);
  chmodSync(join(repo, '.husky', 'pre-push'), 0o755);
  assert.equal(git(repo, ['config', 'core.hooksPath', '.husky']).status, 0);
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.deepEqual(readFileSync(join(repo, '.husky', 'pre-commit')), original);
});

test('4c: husky CRLF — append uses CRLF, uninstall restores bytes', () => {
  const repo = initRepo();
  installTooling(repo);
  mkdirSync(join(repo, '.husky'), { recursive: true });
  const original = Buffer.from('#!/bin/sh\r\necho keep\r\n', 'utf8');
  writeFileSync(join(repo, '.husky', 'pre-commit'), original);
  writeFileSync(join(repo, '.husky', 'pre-push'), Buffer.from('#!/bin/sh\r\necho keep\r\n', 'utf8'));
  chmodSync(join(repo, '.husky', 'pre-commit'), 0o755);
  chmodSync(join(repo, '.husky', 'pre-push'), 0o755);
  assert.equal(git(repo, ['config', 'core.hooksPath', '.husky']).status, 0);
  assert.equal(runCli(repo, ['setup']).status, 0);
  const mid = readFileSync(join(repo, '.husky', 'pre-commit'), 'utf8');
  assert.match(mid, /\r\n/);
  assert.ok(mid.includes(LINE_PRE));
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.deepEqual(readFileSync(join(repo, '.husky', 'pre-commit')), original);
});

test('4d: husky already contains our line — setup neither adds nor removes', () => {
  const repo = initRepo();
  installTooling(repo);
  mkdirSync(join(repo, '.husky'), { recursive: true });
  const body = `#!/bin/sh\n${LINE_PRE}\necho keep\n`;
  writeFileSync(join(repo, '.husky', 'pre-commit'), body);
  writeFileSync(join(repo, '.husky', 'pre-push'), `#!/bin/sh\n${LINE_PUSH}\necho keep\n`);
  chmodSync(join(repo, '.husky', 'pre-commit'), 0o755);
  chmodSync(join(repo, '.husky', 'pre-push'), 0o755);
  assert.equal(git(repo, ['config', 'core.hooksPath', '.husky']).status, 0);
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.equal(readFileSync(join(repo, '.husky', 'pre-commit'), 'utf8'), body);
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.equal(readFileSync(join(repo, '.husky', 'pre-commit'), 'utf8'), body);
});

test('5: husky 644 — setup adds exec bit; doctor red without it; uninstall restores', () => {
  const repo = initRepo();
  installTooling(repo);
  mkdirSync(join(repo, '.husky'), { recursive: true });
  writeFileSync(join(repo, '.husky', 'pre-commit'), '#!/bin/sh\necho x\n', {
    mode: 0o644,
  });
  writeFileSync(join(repo, '.husky', 'pre-push'), '#!/bin/sh\necho x\n', {
    mode: 0o644,
  });
  chmodSync(join(repo, '.husky', 'pre-commit'), 0o644);
  chmodSync(join(repo, '.husky', 'pre-push'), 0o644);
  assert.equal(git(repo, ['config', 'core.hooksPath', '.husky']).status, 0);
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.ok(statSync(join(repo, '.husky', 'pre-commit')).mode & 0o111);
  assert.ok(statSync(join(repo, '.husky', 'pre-push')).mode & 0o111);
  const st = readState(repo);
  assert.ok(st.huskyFiles?.['pre-commit']?.originalMode != null);

  chmodSync(join(repo, '.husky', 'pre-commit'), 0o644);
  const doc = runCli(repo, ['doctor']);
  assert.equal(doc.status, 1, out(doc));
  assert.match(out(doc), /執行|權限|不可執行|exec/i);

  chmodSync(join(repo, '.husky', 'pre-commit'), 0o755);
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.equal(statSync(join(repo, '.husky', 'pre-commit')).mode & 0o111, 0);
});

test('6: readonly husky files — setup exits 1 with clear message, zero changes', () => {
  const repo = initRepo();
  installTooling(repo);
  mkdirSync(join(repo, '.husky'), { recursive: true });
  const pre = join(repo, '.husky', 'pre-commit');
  const push = join(repo, '.husky', 'pre-push');
  writeFileSync(pre, '#!/bin/sh\necho keep\n');
  writeFileSync(push, '#!/bin/sh\necho keep\n');
  chmodSync(pre, 0o555);
  chmodSync(push, 0o555);
  assert.equal(git(repo, ['config', 'core.hooksPath', '.husky']).status, 0);
  const beforePre = readFileSync(pre);
  const beforePush = readFileSync(push);
  const r = runCli(repo, ['setup']);
  assert.equal(r.status, 1, out(r));
  assert.match(out(r), /唯讀|不可寫|寫入|權限/);
  assert.doesNotMatch(out(r), /TypeError|EACCES[\s\S]*at /);
  assert.deepEqual(readFileSync(pre), beforePre);
  assert.deepEqual(readFileSync(push), beforePush);
  assert.ok(!existsSync(join(repo, '.git', 'agent-guard', 'state.json')));
  chmodSync(pre, 0o755);
  chmodSync(push, 0o755);
});

test('7: empty/whitespace hooksPath — stop exit 1, zero changes', () => {
  for (const val of ['', ' ', '\t']) {
    const repo = initRepo();
    installTooling(repo);
    assert.equal(git(repo, ['config', '--local', 'core.hooksPath', val]).status, 0);
    const before = readFileSync(join(repo, '.git', 'config'), 'utf8');
    const r = runCli(repo, ['setup']);
    assert.equal(r.status, 1, out(r));
    assert.match(out(r), /空|空白|hooksPath|停止/);
    assert.equal(readFileSync(join(repo, '.git', 'config'), 'utf8'), before);
    assert.ok(!existsSync(join(repo, '.git', 'agent-guard', 'state.json')));
  }
});

test('8a: pre-commit uses HEAD as base not index (silent delete blocked)', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo, 'live');
  silentDeleteIndex(repo);
  const r = runHook(repo, 'pre-commit');
  assert.notEqual(r.status, 0, out(r));
  assert.match(r.stderr, /規則\s*2|非法移除/);
});

test('8b: changed list must include staged paths (rule 9)', () => {
  // 空 changed 會讓規則 9 失效而誤放行；必須寫入真實 diff 名稱
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo, 'live');
  assert.equal(git(repo, ['checkout', '-B', 'main']).status, 0);
  writeFileSync(join(repo, 'src/features/extra.js'), '// F-001\nexport const x = 1;\n');
  assert.equal(git(repo, ['add', 'src/features/extra.js']).status, 0);
  const r = runHook(repo, 'pre-commit');
  assert.notEqual(r.status, 0, out(r));
  assert.match(r.stderr, /規則\s*9/);
});

test('8c: pre-commit／pre-push 使用實際分支名（非寫死 main）', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo, 'live');
  // 分支名含 F-001：規則 9 應放行與此碼相符的變更；若寫死 main 會誤擋
  assert.equal(git(repo, ['checkout', '-b', 'fix/F-001']).status, 0);
  writeFileSync(join(repo, 'src/features/extra.js'), '// F-001\nexport const x = 1;\n');
  assert.equal(git(repo, ['add', 'src/features/extra.js']).status, 0);
  const pre = runHook(repo, 'pre-commit');
  assert.equal(pre.status, 0, out(pre));
  assert.equal(git(repo, ['commit', '-m', 'ok-f001'], gitEnv()).status, 0);

  const tip = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  const parent = git(repo, ['rev-parse', 'HEAD^']).stdout.trim();
  const push = runHook(
    repo,
    'pre-push',
    ['origin'],
    `refs/heads/fix/F-001 ${tip} refs/heads/fix/F-001 ${parent}\n`,
  );
  assert.equal(push.status, 0, out(push));
});

test('8d: existing remote branch uses merge-base not local^', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo, 'main-ok');
  const bare = tmp('bare-');
  assert.equal(git(bare, ['init', '--bare']).status, 0);
  assert.equal(git(repo, ['remote', 'add', 'origin', bare]).status, 0);
  assert.equal(git(repo, ['push', '-u', 'origin', 'HEAD:main'], gitEnv()).status, 0);
  // 既有遠端分支 tip = main（與 main 同 sha）
  assert.equal(git(repo, ['push', 'origin', 'HEAD:feature/x'], gitEnv()).status, 0);
  const remoteTip = git(repo, ['rev-parse', 'origin/feature/x']).stdout.trim();

  assert.equal(git(repo, ['checkout', '-b', 'feature/x']).status, 0);
  silentDeleteIndex(repo);
  assert.equal(git(repo, ['commit', '-m', 'silent-delete'], gitEnv()).status, 0);
  writeFileSync(join(repo, 'harmless.txt'), 'ok\n');
  assert.equal(git(repo, ['add', 'harmless.txt']).status, 0);
  assert.equal(git(repo, ['commit', '-m', 'harmless'], gitEnv()).status, 0);
  const tip = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  // 一次推兩個 commit：若誤用 local^ 只比 harmless↔silent-delete 會放行
  const r = runHook(
    repo,
    'pre-push',
    ['origin'],
    `refs/heads/feature/x ${tip} refs/heads/feature/x ${remoteTip}\n`,
  );
  assert.notEqual(r.status, 0, out(r));
  assert.match(r.stderr, /規則\s*2|非法移除/);
});

test('9: remote up + default trunk — new branch two commits blocked', () => {
  const repo = initRepo();
  installTooling(repo);
  commitOk(repo, 'trunk-ok');
  const bare = tmp('bare-');
  assert.equal(git(bare, ['init', '--bare']).status, 0);
  assert.equal(git(repo, ['remote', 'add', 'up', bare]).status, 0);
  assert.equal(git(repo, ['push', '-u', 'up', 'HEAD:trunk'], gitEnv()).status, 0);
  assert.equal(
    git(repo, ['symbolic-ref', 'refs/remotes/up/HEAD', 'refs/remotes/up/trunk']).status,
    0,
  );
  // no origin/main
  assert.notEqual(git(repo, ['rev-parse', '--verify', 'origin/main']).status, 0);

  assert.equal(git(repo, ['checkout', '-b', 'feature/sneak']).status, 0);
  silentDeleteIndex(repo);
  assert.equal(git(repo, ['commit', '-m', 'silent-delete'], gitEnv()).status, 0);
  writeFileSync(join(repo, 'harmless.txt'), 'ok\n');
  assert.equal(git(repo, ['add', 'harmless.txt']).status, 0);
  assert.equal(git(repo, ['commit', '-m', 'harmless'], gitEnv()).status, 0);

  const tip = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  const r = runHook(
    repo,
    'pre-push',
    ['up'],
    `refs/heads/feature/sneak ${tip} refs/heads/feature/sneak ${ZERO}\n`,
  );
  assert.notEqual(r.status, 0, out(r));
  assert.match(r.stderr, /規則\s*2|非法移除/);
});
