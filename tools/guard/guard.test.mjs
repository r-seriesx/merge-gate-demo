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

function runGuardRaw(argvTail) {
  assert.ok(existsSync(SCRIPT), `ENOENT: 缺少 ${SCRIPT}`);
  return spawnSync(process.execPath, [SCRIPT, ...argvTail], {
    encoding: 'utf8',
    cwd: REPO,
  });
}

function runGuard(dir, opts = {}) {
  // node path/to/missing.mjs → MODULE_NOT_FOUND，不是 spawn ENOENT
  const args = [dir];
  if (opts.base) args.push('--base', opts.base);
  if (opts.branch) args.push('--branch', opts.branch);
  if (opts.changed) args.push('--changed', opts.changed);
  return runGuardRaw(args);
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
  if (checks.notRe) assert.doesNotMatch(text, checks.notRe);
  if (checks.notRe2) assert.doesNotMatch(text, checks.notRe2);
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
    notRe: /缺/,
  },
  {
    name: 'missing-key',
    exit: 2,
    re: /缺/,
    re2: /approval/,
    notRe: /重複/,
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
    name: 'empty-release',
    exit: 2,
    re: /格式|release/i,
  },
  { name: 'crlf-valid', exit: 0 },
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
  { name: 'crlf-rule1-live-ok', exit: 0 },
  { name: 'rule1-route-prop-order', exit: 0 },
  { name: 'rule1-route-extra-props', exit: 0 },
  { name: 'rule1-route-lowercase', exit: 0 },
  { name: 'rule1-route-nested-handler', exit: 0 },
  { name: 'rule1-route-nested-reordered', exit: 0 },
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
  { name: 'rule2-both-live-ok', exit: 0, base: true },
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
    name: 'rule4-nested-list-orphan',
    exit: 1,
    ruleN: 4,
    tokenRe: /\/api\/zzz/,
  },
  {
    name: 'rule4-nested-fn-orphan',
    exit: 1,
    ruleN: 4,
    tokenRe: /\/api\/zzz/,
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

test('規則9 NUL 分隔非 ASCII 與含引號檔名 → exit 1', () => {
  const head = join(ROOT, 'rule9-unicode-name', 'head');
  const tmp = mkdtempSync(join(tmpdir(), 'guard-changed-nul-'));
  const changed = join(tmp, 'changed.txt');
  writeFileSync(
    changed,
    Buffer.from('src/features/中文.js\0src/features/say"hi.js\0', 'utf8'),
  );
  try {
    assertCase(
      'rule9-unicode-name',
      runGuard(head, { branch: 'feat/F-001', changed }),
      1,
      { ruleN: 9, tokenRe: /F-002/ },
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('規則9 略過 testdata 路徑與非 src/features → exit 0', () => {
  const head = join(ROOT, 'rule9-branch-ok', 'head');
  const tmp = mkdtempSync(join(tmpdir(), 'guard-changed-'));
  const changed = join(tmp, 'changed.txt');
  writeFileSync(
    changed,
    [
      'testdata/contract/rule1-live-ok/head/src/features/a.js',
      'tools/guard/guard.mjs',
      'README.md',
      '',
    ].join('\n'),
  );
  try {
    // 變更清單含 testdata 功能檔，但相對 head 不存在；改在 repo 根目錄跑
    const r = spawnSync(
      process.execPath,
      [
        SCRIPT,
        REPO,
        '--branch',
        'feat/misc-docs',
        '--changed',
        changed,
      ],
      { encoding: 'utf8', cwd: REPO },
    );
    assert.equal(r.status, 0, r.stderr);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

const MISSING_BASE = join(ROOT, 'no-such-base-dir');
const MISSING_CHANGED = join(ROOT, 'no-such-changed.txt');
const VALID_DIR = join(ROOT, 'valid');

const CLI_CASES = [
  {
    name: '缺 --base 值',
    argv: [VALID_DIR, '--base'],
    exit: 2,
    re: /--base|缺/,
  },
  {
    name: '缺 --branch 值',
    argv: [VALID_DIR, '--branch'],
    exit: 2,
    re: /--branch|缺/,
  },
  {
    name: '缺 --changed 值',
    argv: [VALID_DIR, '--changed'],
    exit: 2,
    re: /--changed|缺/,
  },
  {
    name: '只有 --branch',
    argv: [VALID_DIR, '--branch', 'feat/F-001'],
    exit: 2,
    re: /--changed|成對|缺/,
  },
  {
    name: '只有 --changed',
    argv: [VALID_DIR, '--changed', join(ROOT, 'cli-changed-list.txt')],
    exit: 2,
    re: /--branch|成對|缺/,
  },
  {
    name: '不存在的 --base',
    argv: [VALID_DIR, '--base', MISSING_BASE],
    exit: 2,
    re: /無法讀取|不存在|缺/,
  },
  {
    name: '不存在的 --changed',
    argv: [
      VALID_DIR,
      '--branch',
      'feat/F-001',
      '--changed',
      MISSING_CHANGED,
    ],
    exit: 2,
    re: /無法讀取|--changed/,
  },
];

for (const c of CLI_CASES) {
  test(`CLI ${c.name} → exit ${c.exit}`, () => {
    assertCase(c.name, runGuardRaw(c.argv), c.exit, c);
  });
}

test('破壞：拿掉仍為已上線判斷時 both-live 變紅', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'guard-break-'));
  const broken = join(tmp, 'guard.mjs');
  const src = readFileSync(SCRIPT, 'utf8');
  const needle = "const stillLive = hf && hf.status === '已上線';";
  assert.ok(src.includes(needle), '找不到 stillLive 判斷');
  writeFileSync(broken, src.replace(needle, 'const stillLive = false;'));
  const head = join(ROOT, 'rule2-both-live-ok', 'head');
  const base = join(ROOT, 'rule2-both-live-ok', 'base');
  try {
    const r = spawnSync(
      process.execPath,
      [broken, head, '--base', base],
      { encoding: 'utf8', cwd: REPO },
    );
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /規則\s*2/);
    assert.match(r.stderr, /F-001/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('破壞：--changed 只依換行切時 NUL 清單漏報', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'guard-break-nul-'));
  const broken = join(tmp, 'guard.mjs');
  const src = readFileSync(SCRIPT, 'utf8');
  const needle = "changedPaths = text.includes('\\0')";
  assert.ok(src.includes("text.includes('\\0')"), '找不到 NUL 分支');
  writeFileSync(
    broken,
    src.replace(
      /changedPaths = text\.includes\('\\0'\)[\s\S]*?\.filter\(Boolean\);/,
      `changedPaths = text
            .split(/\\r?\\n/)
            .map((l) => l.trim())
            .filter(Boolean);`,
    ),
  );
  const changed = join(tmp, 'changed.txt');
  writeFileSync(
    changed,
    Buffer.from('src/features/中文.js\0', 'utf8'),
  );
  try {
    const r = spawnSync(
      process.execPath,
      [
        broken,
        join(ROOT, 'rule9-unicode-name', 'head'),
        '--branch',
        'feat/F-001',
        '--changed',
        changed,
      ],
      { encoding: 'utf8', cwd: REPO },
    );
    assert.equal(r.status, 0, `應漏報規則 9：${r.stderr}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('破壞：掃描只取最外層時 nested orphan 變綠', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'guard-break-outer-'));
  const broken = join(tmp, 'guard.mjs');
  const src = readFileSync(SCRIPT, 'utf8');
  const needle = 'i = closed ? start + 1 : i + 1;';
  assert.ok(src.includes(needle), '找不到內層前進邏輯');
  writeFileSync(
    broken,
    src.replace(needle, 'i = closed ? j : i + 1;'),
  );
  try {
    const r = spawnSync(
      process.execPath,
      [broken, join(ROOT, 'rule4-nested-list-orphan', 'head')],
      { encoding: 'utf8', cwd: REPO },
    );
    const ok =
      r.status === 0 ||
      !/規則\s*4/.test(r.stderr || '') ||
      !/\/api\/zzz/.test(r.stderr || '');
    assert.ok(ok, `只取最外層時不應正確報規則 4：${r.stderr}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('已知限制：正則字面值含大括號不當機', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'guard-re-brace-'));
  try {
    spawnSync('cp', ['-a', join(ROOT, 'rule1-live-ok', 'head'), join(tmp, 'head')], {
      encoding: 'utf8',
    });
    writeFileSync(
      join(tmp, 'head', 'src', 'routes', 'index.js'),
      'export const routes = [{ method: "GET", path: "/api/a", handler: /{/ }];\n',
    );
    const start = Date.now();
    const g = spawnSync(process.execPath, [SCRIPT, join(tmp, 'head')], {
      encoding: 'utf8',
      cwd: REPO,
      timeout: 2000,
    });
    assert.ok(Date.now() - start < 2000, '逾時');
    assert.equal(g.error, undefined);
    assert.ok([0, 1, 2].includes(g.status));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('破壞：還原 [^{}] 路由掃描時 nested-handler 變紅', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'guard-break-routes-'));
  const broken = join(tmp, 'guard.mjs');
  const src = readFileSync(SCRIPT, 'utf8');
  assert.ok(
    src.includes('function extractBraceObjects'),
    '找不到平衡括號掃描',
  );
  const reverted = src.replace(
    /function parseRoutes\(text\) \{[\s\S]*?\n\}/,
    `function parseRoutes(text) {
  const out = [];
  const src = stripComments(text);
  const objRe = /\\{[^{}]*\\}/g;
  let m;
  while ((m = objRe.exec(src))) {
    const body = m[0];
    const method = body.match(/\\bmethod\\s*:\\s*['"](\\w+)['"]/i);
    const path = body.match(/\\bpath\\s*:\\s*['"]([^'"]+)['"]/);
    if (method && path) out.push(\`\${method[1].toUpperCase()} \${path[1]}\`);
  }
  return out;
}`,
  );
  assert.notEqual(reverted, src, '必須替換 parseRoutes');
  writeFileSync(broken, reverted);
  try {
    for (const name of [
      'rule1-route-nested-handler',
      'rule1-route-nested-reordered',
    ]) {
      const r = spawnSync(
        process.execPath,
        [broken, join(ROOT, name, 'head')],
        { encoding: 'utf8', cwd: REPO },
      );
      assert.equal(r.status, 1, `${name}: ${r.stderr}`);
      assert.match(r.stderr, /規則\s*1/);
      assert.match(r.stderr, /F-001/);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
