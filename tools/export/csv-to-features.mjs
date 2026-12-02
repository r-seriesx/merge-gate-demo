#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HEADER_MAP = {
  Name: 'name',
  Status: 'status',
  KAP_功能代碼: 'code',
  KAP_入口: 'entry',
  KAP_介面入口: 'uiEntries',
  KAP_發布批次: 'release',
  KAP_變更核准: 'approval',
};

const REQUIRED_HEADERS = Object.keys(HEADER_MAP);

const STATUS_MAP = {
  'Not Started': '規劃中',
  'In progress': '規劃中',
  Review: '規劃中',
  Released: '已上線',
  Deprecated: '已移除',
  規劃中: '規劃中',
  已上線: '已上線',
  已移除: '已移除',
};

const APPROVAL_SET = new Set(['待核准', '已核准', '移除已核准']);

const CODE_RE = /^F-\d+$/;

/** Mapped fields that must not contain newlines (uiEntries may). */
const NO_NEWLINE_HEADERS = [
  'Name',
  'Status',
  'KAP_功能代碼',
  'KAP_入口',
  'KAP_發布批次',
  'KAP_變更核准',
];

/** Strip UTF-8 BOM and parse RFC4180-ish CSV into string[][]. */
export function parseCsv(text) {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let i = 0;
  let inQuotes = false;
  let colIndex = 0;
  let lineNo = 1;
  /** @type {string[] | null} */
  let headerCells = null;
  let uiEntriesCol = -1;

  const failUnclosedQuote = () => {
    const header =
      headerCells && colIndex < headerCells.length
        ? headerCells[colIndex].trim()
        : '';
    if (header) {
      fail(`第 ${lineNo} 列欄位「${header}」引號未收尾`);
    }
    fail(`第 ${lineNo} 列 CSV 引號欄位未收尾`);
  };

  const finishRow = () => {
    row.push(field);
    field = '';
    if (headerCells === null) {
      headerCells = row.map((h) => h.trim());
      uiEntriesCol = headerCells.indexOf('KAP_介面入口');
    }
    rows.push(row);
    row = [];
    colIndex = 0;
  };

  while (i < input.length) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        if (i < input.length) {
          const next = input[i];
          if (next !== ',' && next !== '\r' && next !== '\n') {
            fail('CSV 引號欄位結束後出現非法字元');
          }
        }
        continue;
      }
      if (ch === '\r' || ch === '\n') {
        // Only KAP_介面入口 may embed newlines inside quotes; all other
        // columns (mapped or not) must fail so spanning quotes cannot
        // silently swallow rows.
        if (headerCells === null || colIndex !== uiEntriesCol) {
          failUnclosedQuote();
        }
        field += ch;
        i += 1;
        if (ch === '\r' && input[i] === '\n') {
          field += '\n';
          i += 1;
        }
        lineNo += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }

    if (ch === ',') {
      row.push(field);
      field = '';
      colIndex += 1;
      i += 1;
      continue;
    }

    if (ch === '\r') {
      finishRow();
      i += 1;
      if (input[i] === '\n') i += 1;
      lineNo += 1;
      continue;
    }

    if (ch === '\n') {
      finishRow();
      i += 1;
      lineNo += 1;
      continue;
    }

    field += ch;
    i += 1;
  }

  if (inQuotes) {
    failUnclosedQuote();
  }
  pushFinalRecord(rows, row, field, inQuotes);
  dropEmptyRowFromTrailingNewline(rows);
  return rows;
}

function pushFinalRecord(rows, row, field, inQuotes) {
  if (field.length > 0 || row.length > 0 || inQuotes) {
    row.push(field);
    rows.push(row);
  }
}

function dropEmptyRowFromTrailingNewline(rows) {
  if (
    rows.length > 0 &&
    rows[rows.length - 1].length === 1 &&
    rows[rows.length - 1][0] === ''
  ) {
    rows.pop();
  }
}

function fail(message) {
  const err = new Error(message);
  err.userMessage = message;
  throw err;
}

function mapStatus(code, raw) {
  const value = raw.trim();
  if (Object.prototype.hasOwnProperty.call(STATUS_MAP, value)) {
    return STATUS_MAP[value];
  }
  fail(`功能 ${code} 的 status「${value}」未知`);
}

function splitUiEntries(raw) {
  if (raw == null || String(raw).trim() === '') return [];
  return String(raw)
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Convert parsed CSV rows to Feature[].
 * Feature key order: code, name, status, entry, uiEntries, release, approval
 */
export function rowsToFeatures(rows) {
  if (rows.length === 0) {
    fail('缺必要欄：CSV 為空');
  }

  const headerRow = rows[0].map((h) => h.trim());
  const indexByHeader = new Map();
  for (let i = 0; i < headerRow.length; i += 1) {
    indexByHeader.set(headerRow[i], i);
  }

  const missing = REQUIRED_HEADERS.filter((h) => !indexByHeader.has(h));
  if (missing.length > 0) {
    fail(`缺必要欄：${missing.join('、')}`);
  }

  const col = (name) => indexByHeader.get(name);
  const seen = new Set();
  const features = [];

  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r];
    const cell = (name) => {
      const idx = col(name);
      return idx < cells.length ? cells[idx] ?? '' : '';
    };

    for (const header of NO_NEWLINE_HEADERS) {
      const raw = String(cell(header));
      if (/[\r\n]/.test(raw)) {
        fail(`第 ${r + 1} 列欄位「${header}」含換行`);
      }
    }

    // Empty after trim → skip the row. Non-empty raw must match /^F-\d+$/
    // without trimming (leading/trailing spaces are invalid, not empty).
    const code = String(cell('KAP_功能代碼'));
    if (code.trim() === '') continue;
    if (!CODE_RE.test(code)) {
      fail(`功能代碼「${code}」格式無效（須符合 F-數字）`);
    }
    if (seen.has(code)) {
      fail(`功能代碼 ${code} 重複`);
    }
    seen.add(code);

    const name = String(cell('Name')).trim();
    const status = mapStatus(code, cell('Status'));
    const entry = String(cell('KAP_入口')).trim();
    if (status === '已上線' && entry === '') {
      fail(`功能 ${code} 狀態為已上線但 entry（入口）為空`);
    }

    const uiEntries = splitUiEntries(cell('KAP_介面入口'));
    const release = String(cell('KAP_發布批次')).trim();
    if (release === '') {
      fail(`功能 ${code} 的 release（發布批次）不可為空`);
    }

    const approval = String(cell('KAP_變更核准')).trim();
    if (!APPROVAL_SET.has(approval)) {
      fail(`功能 ${code} 的 approval「${approval}」無效`);
    }

    features.push({
      code,
      name,
      status,
      entry,
      uiEntries,
      release,
      approval,
    });
  }

  return features;
}

function parseArgs(argv) {
  if (argv.length < 3) {
    fail('用法：node tools/export/csv-to-features.mjs <csv> -o <out>');
  }
  const csvPath = argv[0];
  const oIdx = argv.indexOf('-o');
  if (oIdx === -1 || oIdx + 1 >= argv.length) {
    fail('用法：node tools/export/csv-to-features.mjs <csv> -o <out>');
  }
  const outPath = argv[oIdx + 1];
  return { csvPath, outPath };
}

function main(argv = process.argv.slice(2)) {
  try {
    const { csvPath, outPath } = parseArgs(argv);
    const text = readFileSync(csvPath, 'utf8');
    const rows = parseCsv(text);
    const features = rowsToFeatures(rows);
    const body = `${JSON.stringify(features, null, 2)}\n`;
    writeFileSync(outPath, body, 'utf8');
    process.exitCode = 0;
  } catch (err) {
    const msg = err?.userMessage || err?.message || String(err);
    process.stderr.write(`${msg}\n`);
    process.exitCode = 1;
  }
}

const runningAsCli =
  Boolean(process.argv[1]) &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1]);

if (runningAsCli) {
  main();
}
