/**
 * CLI contract for tools/agent-guard/cli.mjs
 *
 *   node tools/agent-guard/cli.mjs <subcommand>
 *
 * Exit codes:
 *   0 — success / --help / uninstall when not installed
 *   1 — doctor 未安裝 / setup outside git / doctor check red
 *   2 — no args / unknown / init 尚未實作
 *
 * State file: <git-dir>/agent-guard/state.json
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = join(__dirname, 'cli.mjs');
const TMP_ROOT = '/tmp/kap-tmp/kap13-c1';

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeTempDir(prefix) {
  mkdirSync(TMP_ROOT, { recursive: true });
  const dir = mkdtempSync(join(TMP_ROOT, prefix));
  tempDirs.push(dir);
  return dir;
}

function initGitRepo() {
  const dir = makeTempDir('repo-');
  const init = spawnSync('git', ['init'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(init.status, 0, init.stderr);
  return dir;
}

function runCli(cwd, args = []) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
  });
}

function gitDir(cwd) {
  const result = spawnSync('git', ['rev-parse', '--git-dir'], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const relative = result.stdout.trim();
  return join(cwd, relative);
}

function statePath(cwd) {
  return join(gitDir(cwd), 'agent-guard', 'state.json');
}

function fileHash(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function combinedOutput(result) {
  return `${result.stdout ?? ''}${result.stderr ?? ''}`;
}

test('no args → exit 2 and usage', () => {
  const repo = initGitRepo();
  const result = runCli(repo, []);
  assert.equal(result.status, 2);
  assert.match(combinedOutput(result), /usage|用法|setup|doctor|uninstall|init/i);
});

test('unknown subcommand → exit 2 and usage', () => {
  const repo = initGitRepo();
  const result = runCli(repo, ['not-a-command']);
  assert.equal(result.status, 2);
  assert.match(combinedOutput(result), /usage|用法|setup|doctor|uninstall|init/i);
});

test('--help → exit 0 and usage', () => {
  const repo = initGitRepo();
  const result = runCli(repo, ['--help']);
  assert.equal(result.status, 0);
  assert.match(combinedOutput(result), /usage|用法|setup|doctor|uninstall|init/i);
});

test('-h → exit 0 and usage', () => {
  const repo = initGitRepo();
  const result = runCli(repo, ['-h']);
  assert.equal(result.status, 0);
  assert.match(combinedOutput(result), /usage|用法|setup|doctor|uninstall|init/i);
});

test('doctor when uninstalled → exit 1 and 未安裝', () => {
  const repo = initGitRepo();
  const result = runCli(repo, ['doctor']);
  assert.equal(result.status, 1);
  assert.match(combinedOutput(result), /未安裝/);
  assert.match(combinedOutput(result), /setup/);
});

test('setup then doctor → exit 0; state.json shape', () => {
  const repo = initGitRepo();
  const setup = runCli(repo, ['setup']);
  assert.equal(setup.status, 0, combinedOutput(setup));

  const path = statePath(repo);
  assert.ok(existsSync(path), 'state.json must exist after setup');
  const state = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(state.version, 1);
  assert.equal(state.hooksPathOriginal, null);
  assert.deepEqual(state.selectedTools, []);
  assert.equal(state.lastDoctor, null);

  const doctor = runCli(repo, ['doctor']);
  assert.equal(doctor.status, 0, combinedOutput(doctor));
});

test('setup twice → both exit 0; state hash unchanged', () => {
  const repo = initGitRepo();
  const first = runCli(repo, ['setup']);
  assert.equal(first.status, 0, combinedOutput(first));
  const path = statePath(repo);
  const hash1 = fileHash(path);

  const second = runCli(repo, ['setup']);
  assert.equal(second.status, 0, combinedOutput(second));
  const hash2 = fileHash(path);
  assert.equal(hash2, hash1);
});

test('setup outside git → exit 1', () => {
  const dir = makeTempDir('nongit-');
  const result = runCli(dir, ['setup']);
  assert.equal(result.status, 1);
  assert.match(combinedOutput(result), /git|儲存庫|倉庫|目錄/i);
});

test('uninstall when not installed → exit 0 and 未安裝，無需移除', () => {
  const repo = initGitRepo();
  const result = runCli(repo, ['uninstall']);
  assert.equal(result.status, 0);
  assert.match(combinedOutput(result), /未安裝，無需移除/);
});

test('setup → uninstall → doctor → 未安裝 exit 1', () => {
  const repo = initGitRepo();
  assert.equal(runCli(repo, ['setup']).status, 0);
  const uninstall = runCli(repo, ['uninstall']);
  assert.equal(uninstall.status, 0, combinedOutput(uninstall));
  assert.ok(!existsSync(join(gitDir(repo), 'agent-guard')));

  const doctor = runCli(repo, ['doctor']);
  assert.equal(doctor.status, 1);
  assert.match(combinedOutput(doctor), /未安裝/);
});

test('init → exit 2 and 尚未實作', () => {
  const repo = initGitRepo();
  const result = runCli(repo, ['init']);
  assert.equal(result.status, 2);
  assert.match(combinedOutput(result), /尚未實作/);
});

test('doctor with corrupt state.json → red reason, no throw, non-zero', () => {
  const repo = initGitRepo();
  assert.equal(runCli(repo, ['setup']).status, 0);
  const path = statePath(repo);
  writeFileSync(path, '{not-json', 'utf8');

  const result = runCli(repo, ['doctor']);
  assert.notEqual(result.status, 0);
  assert.notEqual(result.status, null);
  assert.ok(!result.error, 'CLI must not crash');
  assert.match(combinedOutput(result), /red|紅|無效|損毀|JSON|解析|格式/i);
});
