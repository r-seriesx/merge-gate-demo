/**
 * CLI 契約：tools/guard/guard.mjs
 *
 *   node tools/guard/guard.mjs <dir> [--base <dir>] [--branch <name>] [--changed <file>]
 *
 * Exit：0 全過｜1 規則違規（stderr 含「規則 N」與功能代碼）｜2 契約錯誤
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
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

function assertCase(name, { status, stderr, error }, exit, re) {
  const detail = error?.message || stderr;
  assert.equal(status, exit, detail);
  if (re) assert.match(stripPaths(stderr, name), re);
}

const JSON_CASES = [
  { name: 'valid', exit: 0 },
  { name: 'rule8-live-wrong-batch', exit: 1, re: /規則\s*8|F-001/ },
  { name: 'dup-code', exit: 2, re: /重複|dup|duplicate|F-001/i },
  { name: 'missing-key', exit: 2, re: /缺|必要|missing|key|欄/i },
  { name: 'extra-key', exit: 0 },
  { name: 'unknown-status', exit: 2, re: /未知|status|狀態/i },
  { name: 'live-empty-entry', exit: 2, re: /已上線|entry|入口/ },
  { name: 'empty-ui-entries', exit: 0 },
  { name: 'bad-code-format', exit: 2, re: /格式|code|代碼|F-/i },
  { name: 'rule2-removed-not-approved', exit: 1, re: /規則\s*2|F-001|移除已核准/ },
];

for (const c of JSON_CASES) {
  test(`契約 ${c.name} → exit ${c.exit}`, () => {
    assertCase(c.name, runGuard(join(ROOT, c.name)), c.exit, c.re);
  });
}

const TREE_CASES = [
  { name: 'rule1-live-ok', exit: 0 },
  { name: 'rule1-missing-route', exit: 1, re: /規則\s*1|F-001/ },
  { name: 'rule1-missing-test', exit: 1, re: /規則\s*1|F-001/ },
  { name: 'rule2-silent-delete', exit: 1, base: true, re: /規則\s*2|F-001/ },
  { name: 'rule2-proper-remove', exit: 0, base: true },
  { name: 'rule3-orphan-feature', exit: 1, re: /規則\s*3|F-999/ },
  { name: 'rule4-orphan-route', exit: 1, re: /規則\s*4|\/api\/orphan|orphan/ },
  { name: 'rule5-orphan-ui', exit: 1, re: /規則\s*5|orphan-btn/ },
  { name: 'rule6-missing-ui', exit: 1, re: /規則\s*6|F-001|btn-a/ },
  { name: 'rule7-ui-untested', exit: 1, re: /規則\s*7|F-001|btn-a/ },
];

for (const c of TREE_CASES) {
  test(`規則樹 ${c.name} → exit ${c.exit}`, () => {
    const head = join(ROOT, c.name, 'head');
    const opts = c.base ? { base: join(ROOT, c.name, 'base') } : {};
    assertCase(c.name, runGuard(head, opts), c.exit, c.re);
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
      /規則\s*9|F-001|F-002/,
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
