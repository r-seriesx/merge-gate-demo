/**
 * CLI contract for tools/export/csv-to-features.mjs
 *
 *   node tools/export/csv-to-features.mjs <csv> -o <out>
 *
 * Exit codes:
 *   0 — success; writes features.json array to <out>
 *   non-zero — failure; stderr explains reason; does not write <out>
 *
 * Failure reasons (stderr category substrings):
 *   live empty entry / 已上線+entry空
 *   duplicate code / 重複
 *   unknown status / 未知 status
 *   missing required column / 缺必要欄
 *
 * On failure the output file must not exist.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '../..');
const FIXTURES = join(REPO_ROOT, 'testdata/export');
const OUT_DIR = mkdtempSync(join(tmpdir(), 'export-test-'));
const SCRIPT = join(REPO_ROOT, 'tools/export/csv-to-features.mjs');
const FEATURE_KEYS = [
  'code',
  'name',
  'status',
  'entry',
  'uiEntries',
  'release',
  'approval',
];

test.after(() => {
  rmSync(OUT_DIR, { recursive: true, force: true });
});

function runExport(csvName, outName) {
  const csv = join(FIXTURES, csvName);
  const out = join(OUT_DIR, outName);
  rmSync(out, { force: true });
  const result = spawnSync(process.execPath, [SCRIPT, csv, '-o', out], {
    encoding: 'utf8',
    cwd: REPO_ROOT,
  });
  return { ...result, out };
}

function failureReason(stderr, csvName) {
  const stem = csvName.replace(/\.csv$/, '');
  return [OUT_DIR, FIXTURES, REPO_ROOT, stem].reduce(
    (text, part) => text.split(part).join(''),
    stderr,
  );
}

function assertKeyOrder(features) {
  for (const feature of features) {
    assert.deepEqual(Object.keys(feature), FEATURE_KEYS);
  }
}

test('valid.csv → features.json success', () => {
  const { status, out, stderr } = runExport('valid.csv', 'valid.out.json');
  assert.equal(status, 0, stderr);
  assert.ok(existsSync(out), 'output file must exist');
  const actual = JSON.parse(readFileSync(out, 'utf8'));
  const expected = JSON.parse(
    readFileSync(join(FIXTURES, 'valid.expected.json'), 'utf8'),
  );
  assert.deepEqual(actual, expected);
  assertKeyOrder(actual);
});

test('extra-columns.csv → ignores ExtraThing and succeeds', () => {
  const { status, out, stderr } = runExport(
    'extra-columns.csv',
    'extra-columns.out.json',
  );
  assert.equal(status, 0, stderr);
  assert.ok(existsSync(out), 'output file must exist');
  const actual = JSON.parse(readFileSync(out, 'utf8'));
  const expected = [
    {
      code: 'F-050',
      name: '功能 J',
      status: '已上線',
      entry: 'GET /api/j',
      uiEntries: ['btn-j'],
      release: 'R1',
      approval: '已核准',
    },
  ];
  assert.deepEqual(actual, expected);
  assertKeyOrder(actual);
});

test('bom.csv → strips UTF-8 BOM and succeeds', () => {
  const { status, out, stderr } = runExport('bom.csv', 'bom.out.json');
  assert.equal(status, 0, stderr);
  assert.ok(existsSync(out), 'output file must exist');
  const actual = JSON.parse(readFileSync(out, 'utf8'));
  const expected = [
    {
      code: 'F-070',
      name: '功能 L',
      status: '已上線',
      entry: 'GET /api/l',
      uiEntries: ['btn-l'],
      release: 'R1',
      approval: '已核准',
    },
  ];
  assert.deepEqual(actual, expected);
  assertKeyOrder(actual);
});

test('planned-empty-entry.csv → non-live empty entry succeeds as ""', () => {
  const { status, out, stderr } = runExport(
    'planned-empty-entry.csv',
    'planned-empty-entry.out.json',
  );
  assert.equal(status, 0, stderr);
  assert.ok(existsSync(out), 'output file must exist');
  const actual = JSON.parse(readFileSync(out, 'utf8'));
  const expected = [
    {
      code: 'F-060',
      name: '功能 K',
      status: '規劃中',
      entry: '',
      uiEntries: ['btn-k'],
      release: 'R2',
      approval: '待核准',
    },
  ];
  assert.deepEqual(actual, expected);
  assertKeyOrder(actual);
});

test('status-passthrough.csv → 規劃中/已上線/已移除 pass through unchanged', () => {
  const { status, out, stderr } = runExport(
    'status-passthrough.csv',
    'status-passthrough.out.json',
  );
  assert.equal(status, 0, stderr);
  assert.ok(existsSync(out), 'output file must exist');
  const actual = JSON.parse(readFileSync(out, 'utf8'));
  const expected = [
    {
      code: 'F-080',
      name: '功能 M',
      status: '規劃中',
      entry: 'GET /api/m',
      uiEntries: [],
      release: 'R1',
      approval: '待核准',
    },
    {
      code: 'F-081',
      name: '功能 N',
      status: '已上線',
      entry: 'GET /api/n',
      uiEntries: ['btn-n'],
      release: 'R1',
      approval: '已核准',
    },
    {
      code: 'F-082',
      name: '功能 O',
      status: '已移除',
      entry: 'GET /api/o',
      uiEntries: [],
      release: 'R1',
      approval: '移除已核准',
    },
  ];
  assert.deepEqual(actual, expected);
  assertKeyOrder(actual);
});

test('live-empty-entry.csv → fails; stderr mentions 已上線/entry; no output', () => {
  const { status, out, stderr } = runExport(
    'live-empty-entry.csv',
    'live-empty-entry.out.json',
  );
  assert.notEqual(status, 0);
  assert.match(failureReason(stderr, 'live-empty-entry.csv'), /已上線|entry|入口/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('dup-code.csv → fails; stderr mentions 重複; no output', () => {
  const { status, out, stderr } = runExport('dup-code.csv', 'dup-code.out.json');
  assert.notEqual(status, 0);
  assert.match(failureReason(stderr, 'dup-code.csv'), /重複|dup|duplicate/i);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('unknown-status.csv → fails; stderr mentions 未知 status; no output', () => {
  const { status, out, stderr } = runExport(
    'unknown-status.csv',
    'unknown-status.out.json',
  );
  assert.notEqual(status, 0);
  assert.match(failureReason(stderr, 'unknown-status.csv'), /未知|status/i);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('missing-column.csv → fails; stderr mentions 缺必要欄; no output', () => {
  const { status, out, stderr } = runExport(
    'missing-column.csv',
    'missing-column.out.json',
  );
  assert.notEqual(status, 0);
  assert.match(
    failureReason(stderr, 'missing-column.csv'),
    /缺必要|必要欄|missing|column/i,
  );
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('status-planned-map.csv → In progress/Review map to 規劃中', () => {
  const { status, out, stderr } = runExport(
    'status-planned-map.csv',
    'status-planned-map.out.json',
  );
  assert.equal(status, 0, stderr);
  assert.ok(existsSync(out), 'output file must exist');
  const actual = JSON.parse(readFileSync(out, 'utf8'));
  const expected = [
    {
      code: 'F-090',
      name: '功能 P',
      status: '規劃中',
      entry: 'GET /api/p',
      uiEntries: [],
      release: 'R2',
      approval: '待核准',
    },
    {
      code: 'F-091',
      name: '功能 Q',
      status: '規劃中',
      entry: 'GET /api/q',
      uiEntries: [],
      release: 'R2',
      approval: '待核准',
    },
  ];
  assert.deepEqual(actual, expected);
  assertKeyOrder(actual);
});

test('ui-entries-trim.csv → trims uiEntries and drops blank lines', () => {
  const { status, out, stderr } = runExport(
    'ui-entries-trim.csv',
    'ui-entries-trim.out.json',
  );
  assert.equal(status, 0, stderr);
  assert.ok(existsSync(out), 'output file must exist');
  const actual = JSON.parse(readFileSync(out, 'utf8'));
  const expected = [
    {
      code: 'F-100',
      name: '功能 R',
      status: '已上線',
      entry: 'GET /api/r',
      uiEntries: ['btn-r', 'link-r'],
      release: 'R1',
      approval: '已核准',
    },
  ];
  assert.deepEqual(actual, expected);
  assertKeyOrder(actual);
});

test('live-zh-empty-entry.csv → 已上線 + empty entry fails; names code; no output', () => {
  const { status, out, stderr } = runExport(
    'live-zh-empty-entry.csv',
    'live-zh-empty-entry.out.json',
  );
  assert.notEqual(status, 0);
  const reason = failureReason(stderr, 'live-zh-empty-entry.csv');
  assert.match(reason, /已上線/);
  assert.match(reason, /entry|入口/);
  assert.match(reason, /F-110/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('release.json current binds live releases from valid.csv', () => {
  const release = JSON.parse(
    readFileSync(join(FIXTURES, 'release.json'), 'utf8'),
  );
  assert.deepEqual(release, { current: 'R1' });

  const { status, out, stderr } = runExport('valid.csv', 'valid-release.out.json');
  assert.equal(status, 0, stderr);
  const features = JSON.parse(readFileSync(out, 'utf8'));
  const live = features.filter((f) => f.status === '已上線');
  assert.ok(live.length > 0, 'valid.csv must include live features');
  for (const feature of live) {
    assert.equal(feature.release, release.current);
  }
});

test('unterminated-quote.csv → fails; stderr is 引號未收尾 (not 含換行); no output', () => {
  const { status, out, stderr } = runExport(
    'unterminated-quote.csv',
    'unterminated-quote.out.json',
  );
  assert.notEqual(status, 0);
  const reason = failureReason(stderr, 'unterminated-quote.csv');
  assert.match(reason, /引號未收尾/);
  assert.doesNotMatch(reason, /含換行/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('quote-junk-after.csv → fails; stderr mentions 引號; no output', () => {
  const { status, out, stderr } = runExport(
    'quote-junk-after.csv',
    'quote-junk-after.out.json',
  );
  assert.notEqual(status, 0);
  assert.match(failureReason(stderr, 'quote-junk-after.csv'), /引號/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('quote-space-after.csv → fails; stderr mentions 引號; no output', () => {
  const { status, out, stderr } = runExport(
    'quote-space-after.csv',
    'quote-space-after.out.json',
  );
  assert.notEqual(status, 0);
  assert.match(failureReason(stderr, 'quote-space-after.csv'), /引號/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('quote-span-rows.csv → fails; stderr is 含換行 (span then close); no output', () => {
  const { status, out, stderr } = runExport(
    'quote-span-rows.csv',
    'quote-span-rows.out.json',
  );
  assert.notEqual(status, 0);
  const reason = failureReason(stderr, 'quote-span-rows.csv');
  assert.match(reason, /含換行/);
  assert.doesNotMatch(reason, /引號未收尾/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('quote-swallow-rows.csv → fails; stderr is 含換行 (not 引號未收尾); names Name; no output', () => {
  const { status, out, stderr } = runExport(
    'quote-swallow-rows.csv',
    'quote-swallow-rows.out.json',
  );
  assert.notEqual(status, 0);
  const reason = failureReason(stderr, 'quote-swallow-rows.csv');
  assert.match(reason, /含換行/);
  assert.doesNotMatch(reason, /引號未收尾/);
  assert.match(reason, /Name|名稱/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('extra-column-quote-span.csv → fails; stderr is 含換行; names ExtraThing and row; no output', () => {
  const { status, out, stderr } = runExport(
    'extra-column-quote-span.csv',
    'extra-column-quote-span.out.json',
  );
  assert.equal(status, 1);
  const reason = failureReason(stderr, 'extra-column-quote-span.csv');
  assert.match(reason, /含換行/);
  assert.doesNotMatch(reason, /引號未收尾/);
  assert.match(reason, /ExtraThing/);
  assert.match(reason, /第\s*\d+\s*列/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('quote-closed-newline-name.csv → fails; stderr is 含換行 (quotes closed); no output', () => {
  const { status, out, stderr } = runExport(
    'quote-closed-newline-name.csv',
    'quote-closed-newline-name.out.json',
  );
  assert.notEqual(status, 0);
  const reason = failureReason(stderr, 'quote-closed-newline-name.csv');
  assert.match(reason, /含換行/);
  assert.doesNotMatch(reason, /引號未收尾/);
  assert.match(reason, /Name/);
  assert.match(reason, /第\s*\d+\s*列/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('bad-code.csv → fails; stderr names 功能代碼 and value; no output', () => {
  const { status, out, stderr } = runExport('bad-code.csv', 'bad-code.out.json');
  assert.notEqual(status, 0);
  const reason = failureReason(stderr, 'bad-code.csv');
  assert.match(reason, /功能代碼/);
  assert.match(reason, /BAD-1/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

const NEWLINE_FIELD_CASES = [
  { csv: 'newline-status.csv', header: 'Status' },
  { csv: 'newline-code.csv', header: 'KAP_功能代碼' },
  { csv: 'newline-entry.csv', header: 'KAP_入口' },
  { csv: 'newline-release.csv', header: 'KAP_發布批次' },
  { csv: 'newline-approval.csv', header: 'KAP_變更核准' },
];

for (const { csv, header } of NEWLINE_FIELD_CASES) {
  test(`${csv} → fails; stderr is 含換行; names 「${header}」 and 列號; no output`, () => {
    const { status, out, stderr } = runExport(csv, `${csv}.out.json`);
    assert.notEqual(status, 0);
    const reason = failureReason(stderr, csv);
    assert.match(reason, /含換行/);
    assert.doesNotMatch(reason, /引號未收尾/);
    assert.match(reason, new RegExp(header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(reason, /第\s*\d+\s*列/);
    assert.ok(!existsSync(out), 'output file must not exist on failure');
  });
}

const OK_QUOTE_CASES = [
  'ok-escaped-quotes.csv',
  'ok-comma-in-quotes.csv',
  'ok-crlf.csv',
];

for (const csv of OK_QUOTE_CASES) {
  test(`${csv} → success; output matches expected`, () => {
    const { status, out, stderr } = runExport(csv, `${csv}.out.json`);
    assert.equal(status, 0, stderr);
    assert.ok(existsSync(out), 'output file must exist');
    const actual = JSON.parse(readFileSync(out, 'utf8'));
    const expected = JSON.parse(
      readFileSync(join(FIXTURES, csv.replace(/\.csv$/, '.expected.json')), 'utf8'),
    );
    assert.deepEqual(actual, expected);
    assertKeyOrder(actual);
  });
}

const BAD_CODE_CASES = [
  { csv: 'bad-code-F-.csv', needle: /F-/ },
  { csv: 'bad-code-F-1a.csv', needle: /F-1a/ },
  { csv: 'bad-code-F-01x.csv', needle: /F-01x/ },
  { csv: 'bad-code-f-001.csv', needle: /f-001/ },
  // 契約為 /^F-\d+$/，不得 trim 後再驗；前後空白必須失敗（非空，不可略過）
  { csv: 'bad-code-lead-space.csv', needle: /功能代碼|F-001/ },
  { csv: 'bad-code-trail-space.csv', needle: /F-001/ },
  { csv: 'bad-code-F001.csv', needle: /F001/ },
  { csv: 'bad-code-F-1.5.csv', needle: /F-1\.5/ },
  // JS 預設 \d 只比對 ASCII 數字；全形數字必須失敗
  { csv: 'bad-code-fullwidth.csv', needle: /F-０|全形|格式無效|功能代碼/ },
];

for (const { csv, needle } of BAD_CODE_CASES) {
  test(`${csv} → fails; stderr names 功能代碼; no output`, () => {
    const { status, out, stderr } = runExport(csv, `${csv}.out.json`);
    assert.notEqual(status, 0);
    const reason = failureReason(stderr, csv);
    assert.match(reason, /功能代碼/);
    assert.match(reason, needle);
    assert.ok(!existsSync(out), 'output file must not exist on failure');
  });
}

test('bad-code-empty.csv → empty code row skipped; keeps F-600 only', () => {
  const { status, out, stderr } = runExport(
    'bad-code-empty.csv',
    'bad-code-empty.out.json',
  );
  assert.equal(status, 0, stderr);
  assert.ok(existsSync(out), 'output file must exist');
  const actual = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual(actual, [
    {
      code: 'F-600',
      name: '功能 Keep',
      status: '已上線',
      entry: 'GET /api/keep',
      uiEntries: ['btn-keep'],
      release: 'R1',
      approval: '已核准',
    },
  ]);
  assertKeyOrder(actual);
});

const SKIP_SUCCESS_CASES = [
  'skip-code-empty-others.csv',
  'skip-blank-line-mid.csv',
  'skip-commas-mid.csv',
  'skip-commas-eof.csv',
  'skip-name-only.csv',
  'skip-whitespace-line.csv',
  'skip-code-whitespace.csv',
  'skip-trailing-empty-lf.csv',
  'skip-trailing-empty-crlf.csv',
  'skip-no-trailing-nl.csv',
];

for (const csv of SKIP_SUCCESS_CASES) {
  test(`${csv} → exit 0; output matches expected; skipped rows absent`, () => {
    const { status, out, stderr } = runExport(csv, `${csv}.out.json`);
    assert.equal(status, 0, stderr);
    assert.ok(existsSync(out), 'output file must exist');
    const actual = JSON.parse(readFileSync(out, 'utf8'));
    const expected = JSON.parse(
      readFileSync(join(FIXTURES, csv.replace(/\.csv$/, '.expected.json')), 'utf8'),
    );
    assert.deepEqual(actual, expected);
    assertKeyOrder(actual);
    assert.ok(
      !actual.some((f) => /skip|Skip|WS|僅有|空白/i.test(f.name)),
      'skipped rows must not appear in output',
    );
  });
}

test('empty-release.csv → fails; stderr names release and code; no output', () => {
  const { status, out, stderr } = runExport(
    'empty-release.csv',
    'empty-release.out.json',
  );
  assert.notEqual(status, 0);
  const reason = failureReason(stderr, 'empty-release.csv');
  assert.match(reason, /release|發布批次/);
  assert.match(reason, /F-301/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});

test('bad-approval.csv → fails; stderr names approval and code; no output', () => {
  const { status, out, stderr } = runExport(
    'bad-approval.csv',
    'bad-approval.out.json',
  );
  assert.notEqual(status, 0);
  const reason = failureReason(stderr, 'bad-approval.csv');
  assert.match(reason, /approval|變更核准/);
  assert.match(reason, /F-302/);
  assert.ok(!existsSync(out), 'output file must not exist on failure');
});
