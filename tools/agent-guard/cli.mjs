#!/usr/bin/env node
/** agent-guard：node tools/agent-guard/cli.mjs <setup|doctor|uninstall|init> */
import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';

const USAGE = `用法: node tools/agent-guard/cli.mjs <subcommand>
子命令: setup | doctor | uninstall | init
選項: -h, --help（exit 0）
結束碼: 0 成功/--help/uninstall未安裝; 1 doctor紅/setup非git; 2 用法/init/狀態損毀或目錄
`;

function defaultState() {
  return {
    version: 1,
    hooksPathOriginal: null,
    selectedTools: [],
    lastDoctor: null,
  };
}

function isValidState(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const hooks =
    v.hooksPathOriginal === null || typeof v.hooksPathOriginal === 'string';
  const tools = Array.isArray(v.selectedTools);
  const last =
    v.lastDoctor === null ||
    typeof v.lastDoctor === 'string' ||
    typeof v.lastDoctor === 'number';
  return v.version === 1 && hooks && tools && last;
}

function resolveGitDir(cwd = process.cwd()) {
  const r = spawnSync(
    'git',
    ['rev-parse', '--path-format=absolute', '--git-common-dir'],
    { cwd, encoding: 'utf8' },
  );
  if (r.status !== 0) return { ok: false, reason: 'not-git' };
  const lines = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length !== 1 || !isAbsolute(lines[0])) {
    return {
      ok: false,
      reason: 'path-format',
      detail: lines.join(' | ') || '(空)',
    };
  }
  return { ok: true, gitDir: lines[0] };
}

function requireGitDir() {
  const resolved = resolveGitDir();
  if (resolved.ok) return { gitDir: resolved.gitDir, code: 0 };
  if (resolved.reason === 'path-format') {
    process.stderr.write(
      '錯誤: git 版本過舊或不支援 --path-format=absolute（需 Git ≥ 2.31）。' +
        `取得的路徑不是單行絕對路徑: ${resolved.detail}\n`,
    );
    return { gitDir: null, code: 2 };
  }
  process.stderr.write(
    '錯誤: 目前目錄不是 git 儲存庫。請在 git 專案根目錄執行。\n',
  );
  return { gitDir: null, code: 1 };
}

function statePath(gitDir) {
  return join(gitDir, 'agent-guard', 'state.json');
}

function writeStateAtomic(gitDir, state) {
  const dir = join(gitDir, 'agent-guard');
  mkdirSync(dir, { recursive: true });
  const target = statePath(gitDir);
  const tmp = join(dir, `.state.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(tmp, target);
}

function readState(gitDir) {
  const path = statePath(gitDir);
  if (!existsSync(path)) {
    return { path, state: null, parseError: null, shapeError: null };
  }
  try {
    if (statSync(path).isDirectory()) {
      return { path, state: null, parseError: null, shapeError: null, isDir: true };
    }
  } catch (err) {
    return {
      path,
      state: null,
      parseError: `無法讀取 state.json: ${err.message}`,
      shapeError: null,
    };
  }
  try {
    const state = JSON.parse(readFileSync(path, 'utf8'));
    if (!isValidState(state)) {
      return { path, state, parseError: null, shapeError: '狀態檔格式不符' };
    }
    return { path, state, parseError: null, shapeError: null };
  } catch (err) {
    return {
      path,
      state: null,
      parseError: `狀態檔損毀（JSON 解析失敗）: ${err.message}`,
      shapeError: null,
    };
  }
}

const DOCTOR_CHECKS = [
  {
    id: 'installed',
    label: '已安裝（有 state.json）',
    run(ctx) {
      if (ctx.parseError) return { status: 'red', reason: ctx.parseError };
      if (ctx.shapeError) return { status: 'red', reason: ctx.shapeError };
      if (!ctx.state) return { status: 'red', reason: '未安裝' };
      return { status: 'green', reason: '已安裝' };
    },
  },
];

function cmdSetup() {
  const { gitDir, code } = requireGitDir();
  if (!gitDir) return code;
  const info = readState(gitDir);
  if (info.isDir) {
    process.stderr.write(`錯誤: 狀態檔路徑是目錄，無法安裝: ${info.path}\n`);
    return 2;
  }
  if (info.parseError) {
    process.stderr.write('錯誤: 狀態檔損毀，請先修復或移除後再 setup。\n');
    return 2;
  }
  if (info.state && !info.shapeError) return 0;
  writeStateAtomic(gitDir, defaultState());
  process.stdout.write(`已建立 ${statePath(gitDir)}\n`);
  return 0;
}

function cmdDoctor() {
  const { gitDir, code } = requireGitDir();
  if (!gitDir) return code;
  const info = readState(gitDir);
  if (info.isDir) {
    process.stdout.write(
      `[red] 已安裝（有 state.json）: 狀態檔路徑是目錄: ${info.path}\n`,
    );
    return 1;
  }
  if (!info.state && !info.parseError && !info.shapeError) {
    process.stdout.write('未安裝\n');
    process.stdout.write(
      '下一步: 執行 node tools/agent-guard/cli.mjs setup\n',
    );
    return 1;
  }
  const ctx = {
    state: info.shapeError ? null : info.state,
    parseError: info.parseError,
    shapeError: info.shapeError,
  };
  let ok = true;
  for (const check of DOCTOR_CHECKS) {
    const r = check.run(ctx);
    process.stdout.write(`[${r.status}] ${check.label}: ${r.reason}\n`);
    if (r.status !== 'green') ok = false;
  }
  return ok ? 0 : 1;
}

function cmdUninstall() {
  const { gitDir, code } = requireGitDir();
  if (!gitDir) return code;
  const dir = join(gitDir, 'agent-guard');
  if (!existsSync(dir)) {
    process.stdout.write('未安裝，無需移除\n');
    return 0;
  }
  rmSync(dir, { recursive: true, force: true });
  process.stdout.write(`已移除 ${dir}\n`);
  return 0;
}

function main(argv) {
  const args = argv.slice(2);
  if (args.length === 0) {
    process.stderr.write(USAGE);
    return 2;
  }
  const [cmd] = args;
  if (cmd === '--help' || cmd === '-h') {
    process.stdout.write(USAGE);
    return 0;
  }
  if (cmd === 'setup') return cmdSetup();
  if (cmd === 'doctor') return cmdDoctor();
  if (cmd === 'uninstall') return cmdUninstall();
  if (cmd === 'init') {
    process.stdout.write('尚未實作，C-3 才會產出專案層 hook 檔\n');
    return 2;
  }
  process.stderr.write(USAGE);
  return 2;
}

process.exitCode = main(process.argv);
