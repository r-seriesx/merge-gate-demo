#!/usr/bin/env node
/**
 * agent-guard CLI skeleton (C-1)
 *
 *   node tools/agent-guard/cli.mjs <subcommand>
 *
 * Subcommands: setup | doctor | uninstall | init
 * State: <git-dir>/agent-guard/state.json
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const STATE_VERSION = 1;
const STATE_DIR_NAME = 'agent-guard';
const STATE_FILE_NAME = 'state.json';

const USAGE = `用法: node tools/agent-guard/cli.mjs <subcommand>

子命令:
  setup      建立 <git-dir>/agent-guard/state.json
  doctor     檢查安裝狀態（唯讀）
  uninstall  移除 .git/agent-guard/
  init       尚未實作（C-3）

選項:
  -h, --help  顯示此說明並結束（exit 0）

結束碼:
  0  成功 / --help / uninstall 時未安裝
  1  doctor 未安裝或檢查失敗 / setup 不在 git 儲存庫
  2  無子命令、未知子命令、或 init 尚未實作
`;

/** @typedef {'green' | 'red'} CheckStatus */
/** @typedef {{ status: CheckStatus, reason: string }} CheckResult */
/** @typedef {{ id: string, label: string, run: (ctx: DoctorContext) => CheckResult }} DoctorCheck */
/** @typedef {{ statePath: string, state: object | null, parseError: string | null }} DoctorContext */

/** Extensible doctor registry; C-1 ships one check. */
/** @type {DoctorCheck[]} */
const DOCTOR_CHECKS = [
  {
    id: 'installed',
    label: '已安裝（有 state.json）',
    run(ctx) {
      if (ctx.parseError) {
        return { status: 'red', reason: ctx.parseError };
      }
      if (!ctx.state) {
        return { status: 'red', reason: '未安裝' };
      }
      return { status: 'green', reason: '已安裝' };
    },
  },
];

function printUsage(stream = process.stdout) {
  stream.write(USAGE);
}

function resolveGitDir(cwd = process.cwd()) {
  const result = spawnSync('git', ['rev-parse', '--git-dir'], {
    cwd,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    return null;
  }
  return join(cwd, result.stdout.trim());
}

function agentGuardDir(gitDir) {
  return join(gitDir, STATE_DIR_NAME);
}

function stateFilePath(gitDir) {
  return join(agentGuardDir(gitDir), STATE_FILE_NAME);
}

function defaultState() {
  return {
    version: STATE_VERSION,
    hooksPathOriginal: null,
    selectedTools: [],
    lastDoctor: null,
  };
}

function writeStateAtomic(gitDir, state) {
  const dir = agentGuardDir(gitDir);
  mkdirSync(dir, { recursive: true });
  const target = stateFilePath(gitDir);
  const tmp = join(dir, `.state.${process.pid}.${Date.now()}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
  renameSync(tmp, target);
}

function readState(gitDir) {
  const path = stateFilePath(gitDir);
  if (!existsSync(path)) {
    return { state: null, parseError: null, path };
  }
  try {
    const state = JSON.parse(readFileSync(path, 'utf8'));
    return { state, parseError: null, path };
  } catch (err) {
    return {
      state: null,
      parseError: `state.json 無效（JSON 解析失敗）: ${err.message}`,
      path,
    };
  }
}

function cmdSetup() {
  const gitDir = resolveGitDir();
  if (!gitDir) {
    process.stderr.write(
      '錯誤: 目前目錄不是 git 儲存庫。請在 git 專案根目錄執行 setup。\n',
    );
    return 1;
  }
  const { state, parseError } = readState(gitDir);
  if (state && !parseError) {
    return 0;
  }
  writeStateAtomic(gitDir, defaultState());
  process.stdout.write(`已建立 ${stateFilePath(gitDir)}\n`);
  return 0;
}

function cmdDoctor() {
  const gitDir = resolveGitDir();
  if (!gitDir) {
    process.stderr.write('錯誤: 目前目錄不是 git 儲存庫。\n');
    return 1;
  }

  const { state, parseError, path } = readState(gitDir);
  if (!state && !parseError) {
    process.stdout.write('未安裝\n');
    process.stdout.write(
      '下一步: 執行 node tools/agent-guard/cli.mjs setup\n',
    );
    return 1;
  }

  /** @type {DoctorContext} */
  const ctx = { statePath: path, state, parseError };
  let allGreen = true;
  for (const check of DOCTOR_CHECKS) {
    const result = check.run(ctx);
    const mark = result.status === 'green' ? 'green' : 'red';
    process.stdout.write(`[${mark}] ${check.label}: ${result.reason}\n`);
    if (result.status !== 'green') {
      allGreen = false;
    }
  }
  return allGreen ? 0 : 1;
}

function cmdUninstall() {
  const gitDir = resolveGitDir();
  if (!gitDir) {
    process.stderr.write('錯誤: 目前目錄不是 git 儲存庫。\n');
    return 1;
  }
  const dir = agentGuardDir(gitDir);
  if (!existsSync(dir)) {
    process.stdout.write('未安裝，無需移除\n');
    return 0;
  }
  rmSync(dir, { recursive: true, force: true });
  process.stdout.write(`已移除 ${dir}\n`);
  return 0;
}

function cmdInit() {
  process.stdout.write('尚未實作，C-3 才會產出專案層 hook 檔\n');
  return 2;
}

function main(argv) {
  const args = argv.slice(2);
  if (args.length === 0) {
    printUsage(process.stderr);
    return 2;
  }
  const [cmd] = args;
  if (cmd === '--help' || cmd === '-h') {
    printUsage(process.stdout);
    return 0;
  }
  switch (cmd) {
    case 'setup':
      return cmdSetup();
    case 'doctor':
      return cmdDoctor();
    case 'uninstall':
      return cmdUninstall();
    case 'init':
      return cmdInit();
    default:
      printUsage(process.stderr);
      return 2;
  }
}

process.exitCode = main(process.argv);
