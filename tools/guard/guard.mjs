#!/usr/bin/env node
/**
 * 功能守門 CLI
 *   node tools/guard/guard.mjs <dir> [--base <dir>] [--branch <name>] [--changed <file>]
 * Exit: 0 全過｜1 規則違規｜2 契約／讀檔錯誤
 */
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { basename, join } from 'node:path';

const KEYS = ['code', 'name', 'status', 'entry', 'uiEntries', 'release', 'approval'];
const STATUSES = new Set(['規劃中', '已上線', '已移除']);
const APPROVALS = new Set(['待核准', '已核准', '移除已核准']);
const CODE_RE = /^F-\d+$/;

function failContract(msg) {
  process.stderr.write(`${msg}\n`);
  process.exit(2);
}

function takeFlagValue(flag, val) {
  if (val == null || val.startsWith('-')) failContract(`${flag} 缺值`);
  return val;
}

function parseArgs(argv) {
  const out = { dir: null, base: null, branch: null, changed: null };
  const a = argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--base') out.base = takeFlagValue('--base', a[++i]);
    else if (a[i] === '--branch') out.branch = takeFlagValue('--branch', a[++i]);
    else if (a[i] === '--changed') {
      out.changed = takeFlagValue('--changed', a[++i]);
    } else if (!a[i].startsWith('-') && out.dir == null) out.dir = a[i];
    else failContract(`未知參數 ${a[i]}`);
  }
  if (!out.dir) failContract('缺少目錄參數');
  if ((out.branch == null) !== (out.changed == null)) {
    failContract('--branch 與 --changed 須成對');
  }
  return out;
}

function readJson(path) {
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    failContract(`無法讀取 ${basename(path)}`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    failContract(`${basename(path)} 非法 JSON`);
  }
}

function loadContract(dir) {
  const features = readJson(join(dir, 'features.json'));
  const releaseDoc = readJson(join(dir, 'release.json'));
  if (!Array.isArray(features)) failContract('features.json 必須為陣列');
  if (
    !releaseDoc ||
    typeof releaseDoc !== 'object' ||
    typeof releaseDoc.current !== 'string' ||
    releaseDoc.current === ''
  ) {
    failContract('release.json 缺 current 或為空');
  }
  const seen = new Set();
  const list = [];
  for (const row of features) {
    if (!row || typeof row !== 'object') failContract('功能列非法');
    for (const k of KEYS) {
      if (!(k in row)) failContract(`缺 ${k}`);
    }
    const { code, name, status, entry, uiEntries, release, approval } = row;
    if (typeof code !== 'string' || !CODE_RE.test(code)) {
      failContract(`代碼格式不符：${code}`);
    }
    if (seen.has(code)) failContract(`重複代碼 ${code}`);
    seen.add(code);
    if (typeof name !== 'string' || name === '') failContract(`name 空 ${code}`);
    if (!STATUSES.has(status)) failContract(`未知狀態 ${status}`);
    if (typeof entry !== 'string') failContract(`entry 型別錯誤 ${code}`);
    if (status === '已上線' && entry === '') {
      failContract(`已上線入口空 ${code}`);
    }
    if (!Array.isArray(uiEntries) || uiEntries.some((u) => typeof u !== 'string')) {
      failContract(`uiEntries 非法 ${code}`);
    }
    if (typeof release !== 'string' || release === '') {
      failContract(`release 空 ${code}`);
    }
    if (!APPROVALS.has(approval)) failContract(`非法 approval ${approval}`);
    list.push({ code, name, status, entry, uiEntries, release, approval });
  }
  return { features: list, current: releaseDoc.current };
}

function listFiles(dir, ext) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith(ext))
    .map((n) => join(dir, n));
}

/** 剝除單行與區塊註解，保留字串內的斜線與引號內容 */
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "'" || c === '"' || c === '`') {
      out += c;
      i++;
      while (i < src.length) {
        const ch = src[i];
        out += ch;
        if (ch === '\\' && i + 1 < src.length) {
          out += src[i + 1];
          i += 2;
          continue;
        }
        if (ch === c) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (c === '/' && n === '/') {
      i += 2;
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      i += 2;
      while (i + 1 < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i = Math.min(i + 2, src.length);
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** 跳過字串字面值，回傳下一個索引 */
function skipString(src, i) {
  const q = src[i];
  let j = i + 1;
  while (j < src.length) {
    if (src[j] === '\\' && j + 1 < src.length) {
      j += 2;
      continue;
    }
    if (src[j] === q) return j + 1;
    j++;
  }
  return src.length;
}

/** 以平衡括號取出每一層物件區塊（含被包住的內層） */
function extractBraceObjects(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      i = skipString(src, i);
      continue;
    }
    if (c !== '{') {
      i++;
      continue;
    }
    const start = i;
    let depth = 0;
    let j = i;
    let closed = false;
    while (j < src.length) {
      const ch = src[j];
      if (ch === "'" || ch === '"' || ch === '`') {
        j = skipString(src, j);
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          out.push(src.slice(start, j + 1));
          closed = true;
          j++;
          break;
        }
      }
      j++;
    }
    // 前進一格以繼續掃內層，未閉合則跳過避免死循環
    i = closed ? start + 1 : i + 1;
  }
  return out;
}

/** 去掉內層 {...}，只留本層屬性文字 */
function shallowObjectText(body) {
  const inner = body.slice(1, -1);
  let out = '';
  let i = 0;
  while (i < inner.length) {
    const c = inner[i];
    if (c === "'" || c === '"' || c === '`') {
      const next = skipString(inner, i);
      out += inner.slice(i, next);
      i = next;
      continue;
    }
    if (c === '{') {
      let depth = 0;
      let j = i;
      while (j < inner.length) {
        const ch = inner[j];
        if (ch === "'" || ch === '"' || ch === '`') {
          j = skipString(inner, j);
          continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            j++;
            break;
          }
        }
        j++;
      }
      out += ' ';
      i = j > i ? j : i + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function parseRoutes(text) {
  const out = [];
  const src = stripComments(text);
  for (const body of extractBraceObjects(src)) {
    const own = shallowObjectText(body);
    const method = own.match(/\bmethod\s*:\s*['"](\w+)['"]/i);
    const path = own.match(/\bpath\s*:\s*['"]([^'"]+)['"]/);
    if (method && path) out.push(`${method[1].toUpperCase()} ${path[1]}`);
  }
  return out;
}

function parseTestids(text) {
  const out = [];
  const re = /data-testid=["']([^"']+)["']/g;
  let m;
  const src = stripComments(text);
  while ((m = re.exec(src))) out.push(m[1]);
  return out;
}

function parseTestNames(text) {
  const out = [];
  const re = /\btest\s*\(\s*(['"`])([\s\S]*?)\1/g;
  let m;
  const src = stripComments(text);
  while ((m = re.exec(src))) out.push(m[2]);
  return out;
}

function firstLineCode(text) {
  const line = text.split(/\r?\n/, 1)[0] || '';
  const m = line.match(/F-\d+/);
  return m ? m[0] : null;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `@F-001` 後面不得接字母數字；`btn-a` 同理不得被 `btn-ab` 滿足 */
function hasBoundToken(text, token) {
  return new RegExp(
    `(?<![A-Za-z0-9_])${escapeRe(token)}(?![A-Za-z0-9_])`,
  ).test(text);
}

function scanTree(dir) {
  const src = join(dir, 'src');
  if (!existsSync(src) || !statSync(src).isDirectory()) return null;
  const routesPath = join(src, 'routes', 'index.js');
  const pagePath = join(src, 'ui', 'page.js');
  const routes = existsSync(routesPath)
    ? parseRoutes(readFileSync(routesPath, 'utf8'))
    : [];
  const testids = existsSync(pagePath)
    ? parseTestids(readFileSync(pagePath, 'utf8'))
    : [];
  const featureFiles = listFiles(join(src, 'features'), '.js').map((p) => ({
    path: p,
    code: firstLineCode(readFileSync(p, 'utf8')),
  }));
  const tests = listFiles(join(dir, 'tests'), '.test.js').flatMap((p) =>
    parseTestNames(readFileSync(p, 'utf8')),
  );
  return { routes, testids, featureFiles, tests };
}

function checkRules(head, base, tree, branch, changedPaths) {
  const v = [];
  const byCode = new Map(head.features.map((f) => [f.code, f]));

  for (const f of head.features) {
    if (f.status === '已移除' && f.approval !== '移除已核准') {
      v.push({ n: 2, token: f.code, msg: `規則 2：已移除未核准 ${f.code}` });
    }
    if (f.status === '已上線' && f.release !== head.current) {
      v.push({ n: 8, token: f.code, msg: `規則 8：批次不符 ${f.code}` });
    }
  }

  if (base) {
    for (const bf of base.features) {
      if (bf.status !== '已上線') continue;
      const hf = byCode.get(bf.code);
      const stillLive = hf && hf.status === '已上線';
      const properRemove =
        hf && hf.status === '已移除' && hf.approval === '移除已核准';
      if (!stillLive && !properRemove) {
        v.push({ n: 2, token: bf.code, msg: `規則 2：非法移除 ${bf.code}` });
      }
    }
  }

  if (tree) {
    const registeredEntries = new Set(
      head.features.map((f) => f.entry).filter(Boolean),
    );
    const registeredUi = new Set(head.features.flatMap((f) => f.uiEntries));

    for (const f of head.features) {
      if (f.status !== '已上線') continue;
      if (!tree.routes.includes(f.entry)) {
        v.push({ n: 1, token: f.code, msg: `規則 1：缺路由 ${f.code}` });
      }
      const tag = `@${f.code}`;
      if (!tree.tests.some((t) => hasBoundToken(t, tag))) {
        v.push({ n: 1, token: f.code, msg: `規則 1：缺測試 ${f.code}` });
      }
    }

    for (const ff of tree.featureFiles) {
      if (!ff.code || !byCode.has(ff.code)) {
        const token = ff.code || basename(ff.path);
        v.push({ n: 3, token, msg: `規則 3：孤兒功能 ${token}` });
      }
    }

    for (const entry of tree.routes) {
      if (!registeredEntries.has(entry)) {
        const pathOnly = entry.split(/\s+/, 2)[1] || entry;
        v.push({ n: 4, token: pathOnly, msg: `規則 4：孤兒路由 ${pathOnly}` });
      }
    }

    for (const id of tree.testids) {
      if (!registeredUi.has(id)) {
        v.push({ n: 5, token: id, msg: `規則 5：孤兒介面 ${id}` });
      }
    }

    for (const f of head.features) {
      for (const id of f.uiEntries) {
        if (!tree.testids.includes(id)) {
          v.push({ n: 6, token: id, msg: `規則 6：缺介面 ${id}` });
        }
        const tag = `@${f.code}`;
        if (
          !tree.tests.some(
            (t) => hasBoundToken(t, tag) && hasBoundToken(t, id),
          )
        ) {
          v.push({ n: 7, token: id, msg: `規則 7：介面未測 ${id}` });
        }
      }
    }
  }

  if (branch != null && changedPaths != null) {
    const named = new Set([...branch.matchAll(/F-\d+/g)].map((m) => m[0]));
    for (const rel of changedPaths) {
      const norm = rel.replace(/^\.\//, '');
      if (norm === 'features.json' || norm === 'release.json') continue;
      if (norm.startsWith('testdata/')) continue;
      if (!/(^|\/)src\/features\/[^/]+\.js$/.test(norm)) continue;
      const abs = join(head.dir, rel);
      if (!existsSync(abs)) continue;
      const code = firstLineCode(readFileSync(abs, 'utf8'));
      if (!code) continue;
      if (!named.has(code)) {
        const namedList = [...named].join(',');
        v.push({
          n: 9,
          token: code,
          msg: `規則 9：分支點名 ${namedList || '(無)'} 與變更 ${code} 不符`,
        });
      }
    }
  }

  return v;
}

function main() {
  const args = parseArgs(process.argv);
  const head = loadContract(args.dir);
  head.dir = args.dir;
  let base = null;
  if (args.base) {
    base = loadContract(args.base);
    base.dir = args.base;
  }
  const tree = scanTree(args.dir);
  let changedPaths = null;
  if (args.changed != null) {
    try {
      const raw = readFileSync(args.changed);
      const text = raw.toString('utf8');
      changedPaths = text.includes('\0')
        ? text.split('\0').map((l) => l.replace(/^\uFEFF/, '').trim()).filter(Boolean)
        : text
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
    } catch {
      failContract('無法讀取 --changed');
    }
  }
  const violations = checkRules(
    head,
    base,
    tree,
    args.branch,
    changedPaths,
  );
  if (violations.length) {
    for (const x of violations) process.stderr.write(`${x.msg}\n`);
    process.exit(1);
  }
  process.exit(0);
}

main();
