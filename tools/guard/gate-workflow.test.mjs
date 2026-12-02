/**
 * B-3：gate 工作流靜態契約與根目錄守門。
 * env／run 與標準文字整段相等；假 yml 表必須全部被拒絕。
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

function indentOf(line) {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 2;
    else break;
  }
  return n;
}

/** 標準 env（有意改 gate.yml 時須同步改此常數） */
export const CANONICAL_ENV = [
  '          EVENT_NAME: ${{ github.event_name }}',
  '          PR_BRANCH: ${{ github.head_ref }}',
  '          BASE_SHA: ${{ github.event.pull_request.base.sha }}',
  '          HEAD_SHA: ${{ github.sha }}',
].join('\n');

/** 標準 run（有意改 gate.yml 時須同步改此常數） */
export const CANONICAL_RUN = [
  '          set -euo pipefail',
  '          if [ "$EVENT_NAME" = "pull_request" ]; then',
  '            BASE_DIR="$(mktemp -d /tmp/kap-gate-base.XXXXXX)"',
  '            CHANGED="$(mktemp /tmp/kap-gate-changed.XXXXXX)"',
  '            git worktree add --detach "$BASE_DIR" "$BASE_SHA"',
  '            # 首合入前 base 可能尚無契約檔；只寫入暫存工作樹',
  '            if [ ! -f "$BASE_DIR/features.json" ]; then',
  "              printf '%s\\n' '[]' > \"$BASE_DIR/features.json\"",
  '            fi',
  '            if [ ! -f "$BASE_DIR/release.json" ]; then',
  `              printf '%s\\n' '{"current":"R1"}' > "$BASE_DIR/release.json"`,
  '            fi',
  '            git -c core.quotePath=false diff --name-only -z "${BASE_SHA}...${HEAD_SHA}" > "$CHANGED"',
  '            node tools/guard/guard.mjs . \\',
  '              --base "$BASE_DIR" \\',
  '              --branch "$PR_BRANCH" \\',
  '              --changed "$CHANGED"',
  '          else',
  '            node tools/guard/guard.mjs .',
  '          fi',
].join('\n');

/**
 * 取出 key（如 env:／run: |）下方縮排更深的連續行，整段字串（行間 \\n，無尾端多餘 \\n）。
 */
export function extractIndentedBlock(y, keyTest) {
  const lines = y.split(/\r?\n/);
  let keyIndent = null;
  const out = [];
  for (const line of lines) {
    const ind = indentOf(line);
    const t = line.trim();
    if (keyIndent === null) {
      if (keyTest(t, ind)) keyIndent = ind;
      continue;
    }
    if (t === '' && out.length === 0) continue;
    if (t !== '' && ind <= keyIndent) break;
    out.push(line);
  }
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  return out.join('\n');
}

export function extractEnvBlock(y) {
  return extractIndentedBlock(y, (t) => /^env\s*:/.test(t));
}

export function extractRunBlock(y) {
  return extractIndentedBlock(y, (t) => /^run\s*:\s*\|/.test(t));
}

/**
 * 逐行解析 gate.yml（無巢狀量詞）。
 * env／run 預設與標準文字整段相等（opts.skipExact 供破壞測試還原收緊）。
 */
export function assertGateYml(y, opts = {}) {
  assert.equal(typeof y, 'string');
  assert.doesNotMatch(y, /\|\|\s*true/);
  assert.doesNotMatch(y, /continue-on-error/);
  assert.doesNotMatch(y, /(^|[^A-Za-z0-9_])if\s*:/);
  assert.doesNotMatch(y, /(^|[^A-Za-z0-9_])exit\s+0\b/);
  assert.doesNotMatch(y, /gate\.flag/);

  const lines = y.split(/\r?\n/);
  let hasPullRequest = false;
  let inOn = false;
  let inPush = false;
  let pushHasMain = false;
  let inJobs = false;
  let jobNames = [];
  let fetchDepth0 = false;
  let inRun = false;
  let runIndent = 0;
  let runText = '';
  const runBlocks = [];

  for (const line of lines) {
    const ind = indentOf(line);
    const t = line.trim();
    if (!t || t.startsWith('#')) {
      if (inRun) runText += `${line}\n`;
      continue;
    }

    if (/^on\s*:/.test(t) && ind === 0) {
      inOn = true;
      inPush = false;
      inJobs = false;
      inRun = false;
      continue;
    }
    if (inOn && ind === 0 && !/^on\s*:/.test(t)) {
      inOn = false;
      inPush = false;
    }
    if (inOn && ind === 2 && /^pull_request\s*:/.test(t)) {
      hasPullRequest = true;
    }
    if (inOn && ind === 2 && /^push\s*:/.test(t)) {
      inPush = true;
      continue;
    }
    if (inPush) {
      if (ind <= 2 && !/^branches\s*:/.test(t) && !/^-/.test(t)) {
        inPush = false;
      } else {
        if (/branches\s*:\s*\[([^\]]*)\]/.test(t)) {
          const inner = t.replace(/^.*\[/, '').replace(/\].*$/, '');
          if (/(^|[\s,])main([\s,]|$)/.test(inner)) pushHasMain = true;
        }
        if (/^-\s*main\b/.test(t)) pushHasMain = true;
      }
    }

    if (/^jobs\s*:/.test(t) && ind === 0) {
      inJobs = true;
      inOn = false;
      inPush = false;
      inRun = false;
      continue;
    }
    if (inJobs && ind === 2 && /^[A-Za-z_][A-Za-z0-9_-]*\s*:/.test(t)) {
      jobNames.push(t.replace(/\s*:.*$/, ''));
    }

    if (/fetch-depth\s*:\s*0\b/.test(t)) fetchDepth0 = true;

    if (/^run\s*:\s*\|/.test(t)) {
      if (inRun && runText) runBlocks.push(runText);
      inRun = true;
      runIndent = ind;
      runText = '';
      continue;
    }
    if (inRun) {
      if (ind > runIndent) {
        runText += `${line}\n`;
        continue;
      }
      runBlocks.push(runText);
      inRun = false;
      runText = '';
    }
  }
  if (inRun && runText) runBlocks.push(runText);

  assert.equal(hasPullRequest, true, '缺 on.pull_request');
  assert.equal(pushHasMain, true, '缺 on.push.branches main');
  assert.ok(jobNames.includes('gate'), `job 須為 gate，實際 ${jobNames.join(',')}`);
  assert.equal(jobNames.length, 1, '只能有一個 job');
  assert.equal(fetchDepth0, true, '缺 fetch-depth: 0');
  assert.ok(runBlocks.length >= 1, '缺 run 區塊');

  if (!opts.skipExact) {
    assert.equal(extractEnvBlock(y), CANONICAL_ENV, 'env 區塊須與標準文字完全相等');
    assert.equal(extractRunBlock(y), CANONICAL_RUN, 'run 區塊須與標準文字完全相等');
  }

  const run = runBlocks.join('\n');
  assert.match(run, /set -euo pipefail/, '缺 set -euo pipefail');

  if (!opts.allowExprInRun) {
    assert.doesNotMatch(run, /\$\{\{/, 'run 區塊不得含 ${{');
  }

  const elseAt = run.search(/(^|\n)[ \t]*else\b/);
  assert.ok(elseAt >= 0, 'run 須有 else（push 路徑）');
  const ifPart = run.slice(0, elseAt);
  const elsePart = run.slice(elseAt);
  assert.match(
    ifPart,
    /node\s+tools\/guard\/guard\.mjs\s+\./,
    'PR 路徑須執行 guard.mjs',
  );
  assert.doesNotMatch(ifPart, /^\s*echo\s+guard\b/m, 'guard 不得被 echo 取代');
  assert.match(
    ifPart,
    /node\s+tools\/guard\/guard\.mjs\s+\.\s*\\\n[ \t]*--base "\$BASE_DIR"\s*\\\n[ \t]*--branch "\$PR_BRANCH"\s*\\\n[ \t]*--changed "\$CHANGED"/,
    'PR 路徑須為 --base "$BASE_DIR"／--branch "$PR_BRANCH"／--changed "$CHANGED"',
  );
  assert.match(
    ifPart,
    /BASE_DIR="\$\(mktemp[^)]*\)"/,
    'BASE_DIR 須由 mktemp 取得',
  );
  assert.match(
    ifPart,
    /CHANGED="\$\(mktemp[^)]*\)"/,
    'CHANGED 須由 mktemp 取得',
  );
  assert.match(
    ifPart,
    /git\s+worktree\s+add\s+--detach\s+"\$BASE_DIR"\s+"\$BASE_SHA"/,
    '須 git worktree add --detach "$BASE_DIR" "$BASE_SHA"',
  );
  assert.match(
    ifPart,
    /git\s+-c\s+core\.quotePath=false\s+diff\s+--name-only\s+-z\s+"\$\{BASE_SHA\}\.\.\.\$\{HEAD_SHA\}"\s+>\s+"\$CHANGED"/,
    'git diff 須寫入 "$CHANGED" 且含 -z 與 quotePath=false',
  );
  assert.match(
    elsePart,
    /^[ \t]*node\s+tools\/guard\/guard\.mjs\s+\.\s*(#.*)?$/m,
    'push 路徑須只跑 node tools/guard/guard.mjs .',
  );
  assert.doesNotMatch(elsePart, /--base\b|--branch\b|--changed\b/);
}

const GOOD = [
  'name: gate',
  'on:',
  '  pull_request:',
  '  push:',
  '    branches: [main]',
  'jobs:',
  '  gate:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '        with:',
  '          fetch-depth: 0',
  '      - name: Run feature guard',
  '        env:',
  CANONICAL_ENV,
  '        run: |',
  CANONICAL_RUN,
  '',
].join('\n');

function mutate(label, fn) {
  return { name: label, yml: fn(GOOD) };
}

const FAKE_YMLS = [
  mutate('guard 尾端 || true', (y) =>
    y.replace(
      'node tools/guard/guard.mjs . \\\n              --base',
      'node tools/guard/guard.mjs . || true \\\n              --base',
    ),
  ),
  mutate('continue-on-error', (y) =>
    y.replace(
      'runs-on: ubuntu-latest',
      'runs-on: ubuntu-latest\n    continue-on-error: true',
    ),
  ),
  mutate('job if false', (y) =>
    y.replace('runs-on: ubuntu-latest', 'if: false\n    runs-on: ubuntu-latest'),
  ),
  mutate('echo 取代 guard', (y) =>
    y.replace('node tools/guard/guard.mjs . \\', 'echo guard \\'),
  ),
  mutate('拿掉 --base', (y) =>
    y.replace('\n              --base "$BASE_DIR" \\\n', '\n'),
  ),
  mutate('job id 改 check', (y) => y.replace('\n  gate:\n', '\n  check:\n')),
  mutate('拿掉 --branch', (y) =>
    y.replace('\n              --branch "$PR_BRANCH" \\\n', '\n'),
  ),
  mutate('拿掉 --changed', (y) =>
    y.replace('\n              --changed "$CHANGED"', ''),
  ),
  mutate('拿掉 fetch-depth', (y) =>
    y.replace(/\n\s*fetch-depth: 0\n/, '\n'),
  ),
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
      'node tools/guard/guard.mjs . \\\n              --base "$BASE_DIR" \\\n              --branch "$PR_BRANCH" \\\n              --changed "$CHANGED"',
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
    y.replace('name: gate', 'name: other').replace('\n  gate:\n', '\n  other:\n'),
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
    y.replace('\n  gate:\n', '\n  lint:\n').replace('name: gate', 'name: ci'),
  ),
  mutate('run 內插 ${{', (y) =>
    y.replace(
      'if [ "$EVENT_NAME" = "pull_request" ]; then',
      'if [ "${{ github.event_name }}" = "pull_request" ]; then',
    ),
  ),
  mutate('--changed /dev/null', (y) =>
    y.replace('--changed "$CHANGED"', '--changed /dev/null'),
  ),
  mutate('--changed 空字串', (y) =>
    y.replace('--changed "$CHANGED"', '--changed ""'),
  ),
  mutate('--base 改成 .', (y) =>
    y.replace('--base "$BASE_DIR"', '--base .'),
  ),
  mutate('拿掉 git worktree add', (y) =>
    y.replace(
      '            git worktree add --detach "$BASE_DIR" "$BASE_SHA"\n',
      '',
    ),
  ),
  mutate('worktree 用 HEAD 當 base', (y) =>
    y.replace(
      'git worktree add --detach "$BASE_DIR" "$BASE_SHA"',
      'git worktree add --detach "$BASE_DIR" HEAD',
    ),
  ),
  mutate('diff 兩端都用 BASE_SHA', (y) =>
    y.replace(
      'git -c core.quotePath=false diff --name-only -z "${BASE_SHA}...${HEAD_SHA}" > "$CHANGED"',
      'git -c core.quotePath=false diff --name-only -z "${BASE_SHA}...${BASE_SHA}" > "$CHANGED"',
    ),
  ),
  mutate('guard 路徑改成 .bak', (y) =>
    y.replace(
      'node tools/guard/guard.mjs . \\',
      'node tools/guard/guard.mjs.bak . \\',
    ),
  ),
  mutate('push 路徑只 echo 0', (y) =>
    y.replace(
      'else\n            node tools/guard/guard.mjs .',
      'else\n            echo 0',
    ),
  ),
  mutate('HEAD_SHA 改成 base.sha', (y) =>
    y.replace(
      'HEAD_SHA: ${{ github.sha }}',
      'HEAD_SHA: ${{ github.event.pull_request.base.sha }}',
    ),
  ),
  mutate('--changed 尾端多 --x', (y) =>
    y.replace('--changed "$CHANGED"', '--changed "$CHANGED" --x'),
  ),
  mutate('env PR_BRANCH 改成空', (y) =>
    y.replace(
      'PR_BRANCH: ${{ github.head_ref }}',
      'PR_BRANCH: ""',
    ),
  ),
  mutate('run 刪除 mktemp CHANGED 行', (y) =>
    y.replace(
      '            CHANGED="$(mktemp /tmp/kap-gate-changed.XXXXXX)"\n',
      '',
    ),
  ),
  mutate('run 內 else 與 fi 換序', (y) =>
    y.replace(
      '          else\n            node tools/guard/guard.mjs .\n          fi',
      '          fi\n            node tools/guard/guard.mjs .\n          else',
    ),
  ),
  mutate('run 多一行 echo hack', (y) =>
    y.replace(
      'set -euo pipefail\n',
      'set -euo pipefail\n          echo hack\n',
    ),
  ),
  mutate('run 行尾多空白', (y) =>
    y.replace(
      '--changed "$CHANGED"',
      '--changed "$CHANGED"   ',
    ),
  ),
  mutate('run 用 tab 取代縮排空白', (y) =>
    y.replace(
      '          set -euo pipefail',
      '\t\tset -euo pipefail',
    ),
  ),
  mutate('set -euo pipefail 改成 set +e', (y) =>
    y.replace('set -euo pipefail', 'set +e'),
  ),
  mutate('git worktree add 加 || true', (y) =>
    y.replace(
      'git worktree add --detach "$BASE_DIR" "$BASE_SHA"',
      'git worktree add --detach "$BASE_DIR" "$BASE_SHA" || true',
    ),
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

test('實檔 gate.yml 通過 assertGateYml（含 env／run 整段相等）', () => {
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

test('破壞：skipExact 時 HEAD_SHA／--x 再放行', () => {
  const names = ['HEAD_SHA 改成 base.sha', '--changed 尾端多 --x'];
  for (const name of names) {
    const fake = FAKE_YMLS.find((f) => f.name === name);
    assert.ok(fake, `缺假案例 ${name}`);
    let threw = false;
    try {
      assertGateYml(fake.yml, { skipExact: true });
    } catch {
      threw = true;
    }
    assert.equal(threw, false, `skipExact 應放行：${name}`);
  }
});

test('破壞：只檢查旗標名時參數值竄改再放行', () => {
  function onlyFlagNames(y) {
    const runMatch = y.match(/run:\s*\|([\s\S]*)/);
    assert.ok(runMatch);
    const run = runMatch[1];
    assert.match(run, /--base\b/);
    assert.match(run, /--branch\b/);
    assert.match(run, /--changed\b/);
    assert.match(run, /tools\/guard\/guard\.mjs/);
  }
  const names = [
    '--changed /dev/null',
    '--changed 空字串',
    '--base 改成 .',
  ];
  for (const name of names) {
    const fake = FAKE_YMLS.find((f) => f.name === name);
    assert.ok(fake, `缺假案例 ${name}`);
    let threw = false;
    try {
      onlyFlagNames(fake.yml);
    } catch {
      threw = true;
    }
    assert.equal(threw, false, `鬆散旗標名斷言應放行：${name}`);
  }
});

test('破壞：run 區塊加回 ${{ 時實檔斷言失敗', () => {
  const y = loadYml().replace(
    'if [ "$EVENT_NAME" = "pull_request" ]; then',
    'if [ "${{ github.event_name }}" = "pull_request" ]; then',
  );
  assert.throws(() => assertGateYml(y));
});

test('破壞：改回鬆散斷言時假 yml 多數放行', () => {
  function loose(y) {
    assert.match(y, /pull_request/);
    assert.match(y, /push/);
    assert.ok(/branches/.test(y) && /main/.test(y));
    assert.ok(/\bgate\s*:/.test(y));
    assert.match(y, /tools\/guard\/guard\.mjs/);
  }
  let passed = 0;
  for (const fake of FAKE_YMLS) {
    try {
      loose(fake.yml);
      passed++;
    } catch {
      /* rejected */
    }
  }
  assert.ok(passed >= 10, `鬆散斷言應放行多案，實際放行 ${passed}`);
});
