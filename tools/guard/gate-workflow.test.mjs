/**
 * B-3：gate 工作流靜態契約與根目錄守門。
 * 假 yml 表必須全部被 assertGateYml 拒絕；實檔必須通過。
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

/** 舊鬆散斷言（D1 紅燈用）：故意放行多種繞過 */
function assertGateYml(y) {
  assert.match(y, /pull_request/);
  assert.match(y, /push/);
  assert.ok(/branches/.test(y) && /main/.test(y), 'branches/main');
  assert.ok(/\bgate\s*:/.test(y), 'job gate');
  assert.match(y, /tools\/guard\/guard\.mjs/);
  assert.doesNotMatch(y, /gate\.flag/);
}

const GOOD = `name: gate
on:
  pull_request:
  push:
    branches: [main]
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Run feature guard
        env:
          PR_BRANCH: x
          BASE_SHA: y
          HEAD_SHA: z
        run: |
          set -euo pipefail
          if [ "\${GITHUB_EVENT_NAME}" = "pull_request" ]; then
            BASE_DIR="$(mktemp -d /tmp/kap-gate-base.XXXXXX)"
            CHANGED="$(mktemp /tmp/kap-gate-changed.XXXXXX)"
            git worktree add --detach "$BASE_DIR" "$BASE_SHA"
            git -c core.quotePath=false diff --name-only -z "\${BASE_SHA}...\${HEAD_SHA}" > "$CHANGED"
            node tools/guard/guard.mjs . \\
              --base "$BASE_DIR" \\
              --branch "$PR_BRANCH" \\
              --changed "$CHANGED"
          else
            node tools/guard/guard.mjs .
          fi
`;

function mutate(label, fn) {
  return { name: label, yml: fn(GOOD) };
}

const FAKE_YMLS = [
  mutate('guard 尾端 || true', (y) =>
    y.replace(
      'node tools/guard/guard.mjs .',
      'node tools/guard/guard.mjs . || true',
    ),
  ),
  mutate('continue-on-error', (y) =>
    y.replace('runs-on: ubuntu-latest', 'runs-on: ubuntu-latest\n    continue-on-error: true'),
  ),
  mutate('job if false', (y) =>
    y.replace('runs-on: ubuntu-latest', 'if: false\n    runs-on: ubuntu-latest'),
  ),
  mutate('echo 取代 guard', (y) =>
    y.replace(/node tools\/guard\/guard\.mjs \.\\/, 'echo guard \\'),
  ),
  mutate('拿掉 --base', (y) => y.replace(/\n\s*--base "\$BASE_DIR" \\\n/, '\n')),
  mutate('job id 改 check', (y) => y.replace(/\n  gate:\n/, '\n  check:\n')),
  mutate('拿掉 --branch', (y) => y.replace(/\n\s*--branch "\$PR_BRANCH" \\\n/, '\n')),
  mutate('拿掉 --changed', (y) =>
    y.replace(/\n\s*--changed "\$CHANGED"/, ''),
  ),
  mutate('拿掉 fetch-depth', (y) => y.replace(/\n\s*fetch-depth: 0\n/, '\n')),
  mutate('拿掉 push 觸發', (y) =>
    y.replace(/\n  push:\n    branches: \[main\]\n/, '\n'),
  ),
  mutate('pull_request 改 workflow_dispatch', (y) =>
    y.replace('pull_request:', 'workflow_dispatch:'),
  ),
  mutate('奇怪縮排 job', (y) => y.replace(/\n  gate:\n/, '\n gate:\n')),
  mutate('exit 0 吞錯', (y) =>
    y.replace('set -euo pipefail', 'set -euo pipefail\n          exit 0'),
  ),
  mutate('拿掉 set -euo pipefail', (y) =>
    y.replace('set -euo pipefail\n', ''),
  ),
  mutate('push branches 改 develop', (y) =>
    y.replace('branches: [main]', 'branches: [develop]'),
  ),
  mutate('PR 路徑缺 guard.mjs', (y) =>
    y.replace(
      /node tools\/guard\/guard\.mjs \.\\[\s\S]*?--changed "\$CHANGED"/,
      'true',
    ),
  ),
  mutate('push 路徑改成 echo', (y) =>
    y.replace(
      'else\n            node tools/guard/guard.mjs .',
      'else\n            echo skip',
    ),
  ),
  mutate('name 不是 gate 且 job 也改', (y) =>
    y.replace('name: gate', 'name: other').replace(/\n  gate:\n/, '\n  other:\n'),
  ),
  mutate('runs-on 同行夾帶 || true', (y) =>
    y.replace('runs-on: ubuntu-latest', 'runs-on: ubuntu-latest # || true'),
  ),
  mutate('step 級 continue-on-error', (y) =>
    y.replace(
      '- name: Run feature guard',
      '- name: Run feature guard\n        continue-on-error: true',
    ),
  ),
  mutate('branches 用列表但非 main', (y) =>
    y.replace('branches: [main]', 'branches:\n      - develop'),
  ),
  mutate('雙 job 無 gate', (y) =>
    y.replace(/\n  gate:\n/, '\n  lint:\n').replace('name: gate', 'name: ci'),
  ),
];

test('根目錄 features.json／release.json 通過 guard 結束碼 0', () => {
  assert.ok(existsSync(join(REPO, 'features.json')), '缺少 features.json');
  assert.ok(existsSync(join(REPO, 'release.json')), '缺少 release.json');
  assert.ok(existsSync(GUARD), `缺少 ${GUARD}`);
  assert.equal(existsSync(FLAG), false, '根目錄不得保留 gate.flag');
  const r = spawnSync(process.execPath, [GUARD, '.'], {
    encoding: 'utf8',
    cwd: REPO,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test('實檔 gate.yml 通過 assertGateYml', () => {
  assertGateYml(loadYml());
});

test('假 yml 表至少 20 案', () => {
  assert.ok(FAKE_YMLS.length >= 20, `只有 ${FAKE_YMLS.length} 案`);
});

for (const fake of FAKE_YMLS) {
  test(`假 yml 須拒絕：${fake.name}`, () => {
    const start = Date.now();
    let threw = false;
    try {
      assertGateYml(fake.yml);
    } catch {
      threw = true;
    }
    const ms = Date.now() - start;
    assert.ok(ms < 2000, `逾時 ${ms}ms：${fake.name}`);
    assert.equal(threw, true, `應拒絕：${fake.name}`);
  });
}
