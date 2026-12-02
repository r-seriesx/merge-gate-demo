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
const LINE_PUSH = 'node tools/agent-guard/hook.mjs pre-push';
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
  return r.status === 0 ? r.stdout.trim() : null;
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
  const pushOk = runHook(repo, 'pre-push', ['origin'], `refs/heads/main ${tip} refs/heads/main ${parent}\n`);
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
