/**
 * CLI 契約：tools/guard/guard.mjs
 *
 *   node tools/guard/guard.mjs <dir> [--base <dir>] [--branch <name>] [--changed <file>]
 *
 * Exit：0 全過｜1 規則違規（stderr 須同時含「規則 N」與功能代碼）｜2 契約錯誤
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = join(__dirname, '../..');
const ROOT = join(REPO, 'testdata/contract');
const SCRIPT = join(REPO, 'tools/guard/guard.mjs');

function stripPaths(stderr, ...extra) {
  return [ROOT, REPO, SCRIPT, ...extra].reduce(
    (t, p) => t.split(p).join(''),
    stderr,
  );
}

function runGuard(dir, opts = {}) {
  // node path/to/missing.mjs → MODULE_NOT_FOUND，不是 spawn ENOENT
  assert.ok(existsSync(SCRIPT), `ENOENT: 缺少 ${SCRIPT}`);
  const args = [SCRIPT, dir];
  if (opts.base) args.push('--base', opts.base);
  if (opts.branch) args.push('--branch', opts.branch);
  if (opts.changed) args.push('--changed', opts.changed);
  return spawnSync(process.execPath, args, { encoding: 'utf8', cwd: REPO });
}

function assertOnlyRule(text, n) {
  assert.match(text, new RegExp(`規則\\s*${n}`));
  for (let i = 1; i <= 9; i++) {
    if (i === n) continue;
    assert.doesNotMatch(text, new RegExp(`規則\\s*${i}(?!\\d)`));
  }
}

function assertCase(name, { status, stderr, error }, exit, checks = {}) {
  const detail = error?.message || stderr;
  assert.equal(status, exit, detail);
  const text = stripPaths(stderr || '', name);
  if (checks.re) assert.match(text, checks.re);
  if (checks.re2) assert.match(text, checks.re2);
  if (checks.ruleN != null) assertOnlyRule(text, checks.ruleN);
  if (checks.tokenRe) assert.match(text, checks.tokenRe);
  if (checks.tokenRe2) assert.match(text, checks.tokenRe2);
}

function firstFeature(caseName) {
  const raw = readFileSync(join(ROOT, caseName, 'features.json'), 'utf8');
  return JSON.parse(raw)[0];
}

const unknownStatusValue = firstFeature('unknown-status').status;
const badCodeValue = firstFeature('bad-code-format').code;

const JSON_CASES = [
  { name: 'valid', exit: 0 },
  {
    name: 'rule8-live-wrong-batch',
    exit: 1,
    ruleN: 8,
    tokenRe: /F-001/,
  },
  {
    name: 'dup-code',
    exit: 2,
    re: /重複/,
    re2: /F-001/,
  },
  {
    name: 'missing-key',
    exit: 2,
    re: /缺/,
    re2: /approval/,
  },
  { name: 'extra-key', exit: 0 },
  {
    name: 'unknown-status',
    exit: 2,
    re: /狀態|status/i,
    re2: new RegExp(unknownStatusValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  },
  {
    name: 'live-empty-entry',
    exit: 2,
    re: /入口|entry/i,
    re2: /F-001/,
  },
  { name: 'empty-ui-entries', exit: 0 },
  {
    name: 'bad-code-format',
    exit: 2,
    re: /格式/,
    re2: new RegExp(badCodeValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  },
  {
    name: 'rule2-removed-not-approved',
    exit: 1,
    ruleN: 2,
    tokenRe: /F-001/,
  },
];

for (const c of JSON_CASES) {
  test(`契約 ${c.name} → exit ${c.exit}`, () => {
    assertCase(c.name, runGuard(join(ROOT, c.name)), c.exit, c);
  });
}

const TREE_CASES = [
  { name: 'rule1-live-ok', exit: 0 },
  {
    name: 'rule1-missing-route',
    exit: 1,
    ruleN: 1,
    tokenRe: /F-001/,
  },
  {
    name: 'rule1-missing-test',
    exit: 1,
    ruleN: 1,
    tokenRe: /F-001/,
  },
  {
    name: 'rule1-tag-prefix',
    exit: 1,
    ruleN: 1,
    tokenRe: /F-001/,
  },
  {
    name: 'rule1-test-line-comment',
    exit: 1,
    ruleN: 1,
    tokenRe: /F-001/,
  },
  {
    name: 'rule1-test-block-comment',
    exit: 1,
    ruleN: 1,
    tokenRe: /F-001/,
  },
  {
    name: 'rule1-route-commented',
    exit: 1,
    ruleN: 1,
    tokenRe: /F-001/,
  },
  {
    name: 'rule2-silent-delete',
    exit: 1,
    base: true,
    ruleN: 2,
    tokenRe: /F-001/,
  },
  { name: 'rule2-proper-remove', exit: 0, base: true },
  {
    name: 'rule2-demote-to-planned',
    exit: 1,
    base: true,
    ruleN: 2,
    tokenRe: /F-001/,
  },
  {
    name: 'rule2-demote-with-new',
    exit: 1,
    base: true,
    ruleN: 2,
    tokenRe: /F-001/,
  },
  {
    name: 'rule3-orphan-feature',
    exit: 1,
    ruleN: 3,
    tokenRe: /F-999/,
  },
  {
    name: 'rule4-orphan-route',
    exit: 1,
    ruleN: 4,
    tokenRe: /\/api\/orphan/,
  },
  {
    name: 'rule5-orphan-ui',
    exit: 1,
    ruleN: 5,
    tokenRe: /orphan-btn/,
  },
  {
    name: 'rule6-missing-ui',
    exit: 1,
    ruleN: 6,
    tokenRe: /btn-a/,
  },
  {
    name: 'rule7-ui-untested',
    exit: 1,
    ruleN: 7,
    tokenRe: /btn-a/,
  },
  {
    name: 'rule7-ui-id-prefix',
    exit: 1,
    ruleN: 7,
    tokenRe: /btn-a/,
  },
];

for (const c of TREE_CASES) {
  test(`規則樹 ${c.name} → exit ${c.exit}`, () => {
    const head = join(ROOT, c.name, 'head');
    const opts = c.base ? { base: join(ROOT, c.name, 'base') } : {};
    assertCase(c.name, runGuard(head, opts), c.exit, c);
  });
}

test('規則9 分支不符 → exit 1（變更檔為 F-002）', () => {
  const head = join(ROOT, 'rule9-branch-mismatch', 'head');
  const tmp = mkdtempSync(join(tmpdir(), 'guard-changed-'));
  const changed = join(tmp, 'changed.txt');
  writeFileSync(changed, 'src/features/b.js\n');
  try {
    assertCase(
      'rule9-branch-mismatch',
      runGuard(head, { branch: 'feat/F-001-x', changed }),
      1,
      { ruleN: 9, tokenRe: /F-001/, tokenRe2: /F-002/ },
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('規則9 分支符合 → exit 0', () => {
  const head = join(ROOT, 'rule9-branch-ok', 'head');
  const tmp = mkdtempSync(join(tmpdir(), 'guard-changed-'));
  const changed = join(tmp, 'changed.txt');
  writeFileSync(changed, 'src/features/a.js\n');
  try {
    assertCase(
      'rule9-branch-ok',
      runGuard(head, { branch: 'feat/F-001-ok', changed }),
      0,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('規則9 略過根目錄契約檔 → exit 0', () => {
  const head = join(ROOT, 'rule9-contract-files-ok', 'head');
  const tmp = mkdtempSync(join(tmpdir(), 'guard-changed-'));
  const changed = join(tmp, 'changed.txt');
  writeFileSync(changed, 'features.json\nrelease.json\n');
  try {
    assertCase(
      'rule9-contract-files-ok',
      runGuard(head, { branch: 'feat/misc-docs', changed }),
      0,
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
