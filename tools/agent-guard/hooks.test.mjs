/** C-2：setup／uninstall／doctor／hook 契約 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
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
const LINE_PRE = 'node tools/agent-guard/hook.mjs pre-commit';
const LINE_PUSH = 'node tools/agent-guard/hook.mjs pre-push';

const temps = [];
test.after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

function tmp(prefix = 'ag-hooks-') {
  const d = mkdtempSync(join(tmpdir(), prefix));
  temps.push(d);
  return d;
}

function git(cwd, args, env = process.env) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', env });
}

function runCli(cwd, args = [], env = process.env) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env });
}

function runHook(cwd, phase) {
  const hook = join(cwd, 'tools/agent-guard/hook.mjs');
  return spawnSync(process.execPath, [hook, phase], { cwd, encoding: 'utf8' });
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

function commitTree(repo, srcDir, msg = 'i') {
  copyContract(repo, srcDir);
  assert.equal(git(repo, ['add', '-A']).status, 0);
  assert.equal(git(repo, ['commit', '-m', msg], gitEnv()).status, 0);
}

function installTooling(repo) {
  mkdirSync(join(repo, 'tools/agent-guard'), { recursive: true });
  mkdirSync(join(repo, 'tools/guard'), { recursive: true });
  if (existsSync(HOOK_SRC)) cpSync(HOOK_SRC, join(repo, 'tools/agent-guard/hook.mjs'));
  cpSync(GUARD, join(repo, 'tools/guard/guard.mjs'));
}

function hooksPath(repo) {
  const r = git(repo, ['config', '--get', 'core.hooksPath']);
  return r.status === 0 ? r.stdout.trim() : null;
}

function readState(repo) {
  const common = git(repo, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
  ]).stdout.trim();
  return JSON.parse(readFileSync(join(common, 'agent-guard', 'state.json'), 'utf8'));
}

test('setup with no hooksPath → sets tools/agent-guard/git-hooks', () => {
  const repo = initRepo();
  installTooling(repo);
  assert.equal(hooksPath(repo), null);
  const r = runCli(repo, ['setup']);
  assert.equal(r.status, 0, out(r));
  assert.equal(hooksPath(repo), HOOKS_REL);
  const st = readState(repo);
  assert.equal(st.hooksPathOriginal, null);
  assert.equal(st.hooksMode, 'native');
  const pre = join(repo, HOOKS_REL, 'pre-commit');
  const push = join(repo, HOOKS_REL, 'pre-push');
  assert.ok(existsSync(pre) && existsSync(push));
  assert.ok(statSync(pre).mode & 0o111);
  assert.ok(statSync(push).mode & 0o111);
  assert.match(
    readFileSync(pre, 'utf8'),
    /^#!\/bin\/sh\nnode tools\/agent-guard\/hook\.mjs pre-commit\n$/,
  );
});

test('setup with husky hooksPath → append lines, keep hooksPath', () => {
  const repo = initRepo();
  installTooling(repo);
  mkdirSync(join(repo, '.husky'), { recursive: true });
  writeFileSync(join(repo, '.husky', 'pre-commit'), '#!/bin/sh\necho husky-pre\n');
  writeFileSync(join(repo, '.husky', 'pre-push'), '#!/bin/sh\necho husky-push\n');
  assert.equal(git(repo, ['config', 'core.hooksPath', '.husky']).status, 0);
  const r = runCli(repo, ['setup']);
  assert.equal(r.status, 0, out(r));
  assert.equal(hooksPath(repo), '.husky');
  assert.match(readFileSync(join(repo, '.husky', 'pre-commit'), 'utf8'), new RegExp(LINE_PRE));
  assert.match(readFileSync(join(repo, '.husky', 'pre-push'), 'utf8'), new RegExp(LINE_PUSH));
  const st = readState(repo);
  assert.equal(st.hooksMode, 'husky');
  assert.equal(st.hooksPathOriginal, '.husky');
  assert.equal(st.huskyLines['pre-commit'], LINE_PRE);
});

test('setup with foreign hooksPath → exit 1, no changes', () => {
  const repo = initRepo();
  installTooling(repo);
  assert.equal(git(repo, ['config', 'core.hooksPath', '.lefthook']).status, 0);
  const before = readFileSync(join(repo, '.git', 'config'), 'utf8');
  const r = runCli(repo, ['setup']);
  assert.equal(r.status, 1);
  assert.match(out(r), /lefthook|其他|hooksPath|停止/i);
  assert.equal(hooksPath(repo), '.lefthook');
  assert.equal(readFileSync(join(repo, '.git', 'config'), 'utf8'), before);
  assert.ok(!existsSync(join(repo, '.git', 'agent-guard', 'state.json')));
});

test('setup twice → idempotent', () => {
  const repo = initRepo();
  installTooling(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  const cfg1 = readFileSync(join(repo, '.git', 'config'), 'utf8');
  const st1 = readFileSync(join(repo, '.git', 'agent-guard', 'state.json'), 'utf8');
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.equal(readFileSync(join(repo, '.git', 'config'), 'utf8'), cfg1);
  assert.equal(readFileSync(join(repo, '.git', 'agent-guard', 'state.json'), 'utf8'), st1);

  const husky = initRepo();
  installTooling(husky);
  mkdirSync(join(husky, '.husky'), { recursive: true });
  writeFileSync(join(husky, '.husky', 'pre-commit'), '#!/bin/sh\n');
  writeFileSync(join(husky, '.husky', 'pre-push'), '#!/bin/sh\n');
  git(husky, ['config', 'core.hooksPath', '.husky']);
  assert.equal(runCli(husky, ['setup']).status, 0);
  const pre1 = readFileSync(join(husky, '.husky', 'pre-commit'), 'utf8');
  assert.equal(runCli(husky, ['setup']).status, 0);
  assert.equal(readFileSync(join(husky, '.husky', 'pre-commit'), 'utf8'), pre1);
  assert.equal(pre1.split(LINE_PRE).length - 1, 1);
});

test('uninstall restores native hooksPath', () => {
  const repo = initRepo();
  installTooling(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.equal(hooksPath(repo), HOOKS_REL);
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.equal(hooksPath(repo), null);
  assert.ok(!existsSync(join(repo, '.git', 'agent-guard')));
});

test('uninstall removes husky lines only', () => {
  const repo = initRepo();
  installTooling(repo);
  mkdirSync(join(repo, '.husky'), { recursive: true });
  writeFileSync(join(repo, '.husky', 'pre-commit'), '#!/bin/sh\necho keep\n');
  writeFileSync(join(repo, '.husky', 'pre-push'), '#!/bin/sh\necho keep\n');
  git(repo, ['config', 'core.hooksPath', '.husky']);
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.match(readFileSync(join(repo, '.husky', 'pre-commit'), 'utf8'), new RegExp(LINE_PRE));
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.equal(hooksPath(repo), '.husky');
  const pre = readFileSync(join(repo, '.husky', 'pre-commit'), 'utf8');
  assert.match(pre, /echo keep/);
  assert.doesNotMatch(pre, new RegExp(LINE_PRE));
});

test('uninstall when not installed leaves foreign hooksPath', () => {
  const repo = initRepo();
  git(repo, ['config', 'core.hooksPath', '.lefthook']);
  assert.equal(runCli(repo, ['uninstall']).status, 0);
  assert.equal(hooksPath(repo), '.lefthook');
});

test('doctor red when hooksPath changed after native setup', () => {
  const repo = initRepo();
  installTooling(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  assert.equal(runCli(repo, ['doctor']).status, 0);
  git(repo, ['config', 'core.hooksPath', 'other']);
  const r = runCli(repo, ['doctor']);
  assert.equal(r.status, 1);
  assert.match(out(r), /hooksPath/i);
});

test('doctor red when husky line removed', () => {
  const repo = initRepo();
  installTooling(repo);
  mkdirSync(join(repo, '.husky'), { recursive: true });
  writeFileSync(join(repo, '.husky', 'pre-commit'), '#!/bin/sh\n');
  writeFileSync(join(repo, '.husky', 'pre-push'), '#!/bin/sh\n');
  git(repo, ['config', 'core.hooksPath', '.husky']);
  assert.equal(runCli(repo, ['setup']).status, 0);
  writeFileSync(join(repo, '.husky', 'pre-commit'), '#!/bin/sh\n');
  const r = runCli(repo, ['doctor']);
  assert.equal(r.status, 1);
  assert.match(out(r), /husky|pre-commit|行/i);
});

test('doctor warns on HUSKY and init.sh but stays green if hooks ok', () => {
  const repo = initRepo();
  installTooling(repo);
  assert.equal(runCli(repo, ['setup']).status, 0);
  const home = tmp('home-');
  mkdirSync(join(home, '.config', 'husky'), { recursive: true });
  writeFileSync(join(home, '.config', 'husky', 'init.sh'), 'echo hi\n');
  const r = runCli(repo, ['doctor'], { ...process.env, HOME: home, HUSKY: '0' });
  assert.equal(r.status, 0, out(r));
  assert.match(out(r), /HUSKY/);
  assert.match(out(r), /init\.sh/);
});

test('hook pre-commit blocks violating index; clean index passes', () => {
  assert.ok(existsSync(HOOK_SRC));
  const repo = initRepo();
  installTooling(repo);
  commitTree(repo, LIVE_OK, 'ok');
  assert.equal(runCli(repo, ['setup']).status, 0);
  writeFileSync(join(repo, 'note.txt'), 'n\n');
  assert.equal(git(repo, ['add', 'note.txt']).status, 0);
  const ok = runHook(repo, 'pre-commit');
  assert.equal(ok.status, 0, out(ok));

  for (const name of ['features.json', 'release.json', 'src', 'tests']) {
    rmSync(join(repo, name), { recursive: true, force: true });
  }
  copyContract(repo, LIVE_BAD);
  assert.equal(git(repo, ['add', '-A']).status, 0);
  const bad = runHook(repo, 'pre-commit');
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /規則/);
});

test('hook pre-commit fails clearly without HEAD or without guard.mjs', () => {
  assert.ok(existsSync(HOOK_SRC));
  const noHead = initRepo();
  installTooling(noHead);
  copyContract(noHead, LIVE_OK);
  assert.equal(git(noHead, ['add', '-A']).status, 0);
  const r1 = runHook(noHead, 'pre-commit');
  assert.notEqual(r1.status, 0);
  assert.match(out(r1), /HEAD|首次|base/i);

  const noGuard = initRepo();
  installTooling(noGuard);
  commitTree(noGuard, LIVE_OK, 'ok');
  rmSync(join(noGuard, 'tools/guard/guard.mjs'));
  const r2 = runHook(noGuard, 'pre-commit');
  assert.notEqual(r2.status, 0);
  assert.match(out(r2), /guard\.mjs/);
});

test('hook pre-push compares HEAD to merge-base', () => {
  assert.ok(existsSync(HOOK_SRC));
  const repo = initRepo();
  installTooling(repo);
  commitTree(repo, LIVE_OK, 'base');
  assert.equal(runCli(repo, ['setup']).status, 0);
  // second commit still valid
  writeFileSync(join(repo, 'extra.txt'), 'e\n');
  assert.equal(git(repo, ['add', 'extra.txt']).status, 0);
  assert.equal(git(repo, ['commit', '-m', 'extra'], gitEnv()).status, 0);
  const head = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  const root = git(repo, ['rev-parse', 'HEAD~1']).stdout.trim();
  const r = spawnSync(
    process.execPath,
    [join(repo, 'tools/agent-guard/hook.mjs'), 'pre-push'],
    {
      cwd: repo,
      encoding: 'utf8',
      input: `refs/heads/main ${head} refs/heads/main ${root}\n`,
    },
  );
  assert.equal(r.status, 0, out(r));
});

test('setup from subdirectory and linked worktree still configures common state', () => {
  const repo = initRepo();
  installTooling(repo);
  commitTree(repo, LIVE_OK, 'ok');
  mkdirSync(join(repo, 'sub'));
  assert.equal(runCli(join(repo, 'sub'), ['setup']).status, 0);
  assert.equal(hooksPath(repo), HOOKS_REL);

  const wt = join(repo, 'wt2');
  assert.equal(git(repo, ['worktree', 'add', wt, '-b', 'wtb']).status, 0);
  // already installed; idempotent from worktree
  assert.equal(runCli(wt, ['setup']).status, 0);
  assert.equal(hooksPath(wt), HOOKS_REL);
});

const ZERO = '0'.repeat(40);

function runPrePush(repo, localRef, localSha, remoteRef, remoteSha) {
  return spawnSync(
    process.execPath,
    [join(repo, 'tools/agent-guard/hook.mjs'), 'pre-push'],
    {
      cwd: repo,
      encoding: 'utf8',
      input: `${localRef} ${localSha} ${remoteRef} ${remoteSha}\n`,
    },
  );
}

test('pre-push root commit: compliant passes, violating blocked (head-only)', () => {
  assert.ok(existsSync(HOOK_SRC));
  const okRepo = initRepo();
  installTooling(okRepo);
  commitTree(okRepo, LIVE_OK, 'root-ok');
  const okSha = git(okRepo, ['rev-parse', 'HEAD']).stdout.trim();
  const ok = runPrePush(okRepo, 'refs/heads/main', okSha, 'refs/heads/main', ZERO);
  assert.equal(ok.status, 0, out(ok));
  assert.doesNotMatch(out(ok), /merge-base|父提交|已中止/);

  const badRepo = initRepo();
  installTooling(badRepo);
  commitTree(badRepo, LIVE_BAD, 'root-bad');
  const badSha = git(badRepo, ['rev-parse', 'HEAD']).stdout.trim();
  const bad = runPrePush(badRepo, 'refs/heads/main', badSha, 'refs/heads/main', ZERO);
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /規則/);
  assert.doesNotMatch(out(bad), /merge-base|父提交|已中止/);
});

test('pre-push new branch: silent delete then harmless commit still blocked', () => {
  assert.ok(existsSync(HOOK_SRC));
  const repo = initRepo();
  installTooling(repo);
  commitTree(repo, LIVE_OK, 'main-ok');
  const bare = tmp('bare-');
  assert.equal(git(bare, ['init', '--bare']).status, 0);
  assert.equal(git(repo, ['remote', 'add', 'origin', bare]).status, 0);
  assert.equal(git(repo, ['push', '-u', 'origin', 'HEAD:main'], gitEnv()).status, 0);
  assert.equal(
    git(repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']).status,
    0,
  );

  assert.equal(git(repo, ['checkout', '-b', 'feature/sneak']).status, 0);
  // head 單獨合規（空功能表），但相對 main 是非法移除；只比 local^ 會漏掉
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
  assert.equal(git(repo, ['commit', '-m', 'silent-delete'], gitEnv()).status, 0);
  writeFileSync(join(repo, 'harmless.txt'), 'ok\n');
  assert.equal(git(repo, ['add', 'harmless.txt']).status, 0);
  assert.equal(git(repo, ['commit', '-m', 'harmless'], gitEnv()).status, 0);

  const tip = git(repo, ['rev-parse', 'HEAD']).stdout.trim();
  // 舊行為只比 local^：head 單獨合規會放行；應對 origin/main merge-base 擋規則 2
  const r = runPrePush(
    repo,
    'refs/heads/feature/sneak',
    tip,
    'refs/heads/feature/sneak',
    ZERO,
  );
  assert.notEqual(r.status, 0, out(r));
  assert.match(r.stderr, /規則\s*2|非法移除/);
});
