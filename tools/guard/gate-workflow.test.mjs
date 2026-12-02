/**
 * B-3：gate 工作流須真正執行九條規則，且根目錄契約可過守門。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '../..');
const YML = join(REPO, '.github/workflows/gate.yml');
const GUARD = join(REPO, 'tools/guard/guard.mjs');
const FLAG = join(REPO, 'gate.flag');

function loadYml() {
  assert.ok(existsSync(YML), `缺少 ${YML}`);
  return readFileSync(YML, 'utf8');
}

function hasPushMain(y) {
  return (
    /branches"\s*:\s*\[\s*"main"\s*\]/.test(y) ||
    /branches\s*:\s*\[\s*main\s*\]/.test(y) ||
    /branches\s*:\s*\n\s*-\s*main\b/.test(y)
  );
}

function hasJobGate(y) {
  return (
    /"jobs"\s*:\s*\{[^]*?"gate"\s*:/.test(y) ||
    /(^|\n)jobs\s*:\s*\n(?:[ \t]+.+\n)*?[ \t]+gate\s*:/m.test(y) ||
    /(^|\n)\s*gate\s*:\s*\n\s+runs-on\s*:/m.test(y)
  );
}

test('gate.yml 同時含 pull_request 與 push.branches 的 main', () => {
  const y = loadYml();
  assert.match(y, /pull_request/);
  assert.match(y, /push/);
  assert.ok(hasPushMain(y), 'push.branches 須含 main');
});

test('gate.yml 的 job id 或 name 為 gate', () => {
  const y = loadYml();
  assert.ok(hasJobGate(y), 'jobs 須含 gate');
});

test('gate.yml 執行 tools/guard/guard.mjs 且不含 gate.flag', () => {
  const y = loadYml();
  assert.match(y, /tools\/guard\/guard\.mjs/);
  assert.doesNotMatch(y, /gate\.flag/);
  assert.equal(existsSync(FLAG), false, '根目錄不得保留 gate.flag');
});

test('根目錄 features.json／release.json 通過 guard 結束碼 0', () => {
  assert.ok(existsSync(join(REPO, 'features.json')), '缺少 features.json');
  assert.ok(existsSync(join(REPO, 'release.json')), '缺少 release.json');
  assert.ok(existsSync(GUARD), `缺少 ${GUARD}`);
  const r = spawnSync(process.execPath, [GUARD, '.'], {
    encoding: 'utf8',
    cwd: REPO,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});
