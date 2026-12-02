#!/usr/bin/env node
/** agent-guard：node tools/agent-guard/cli.mjs <setup|doctor|uninstall|init> */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const HOOKS_REL = 'tools/agent-guard/git-hooks';
const LINE_PRE = 'node tools/agent-guard/hook.mjs pre-commit';
const LINE_PUSH = 'node tools/agent-guard/hook.mjs pre-push';

const USAGE = `用法: node tools/agent-guard/cli.mjs <subcommand>
子命令: setup | doctor | uninstall | init
選項: -h, --help（exit 0）
結束碼: 0 成功/--help/uninstall未安裝; 1 doctor紅/setup非git或外來hooksPath; 2 用法/init/狀態損毀或目錄/舊git
`;

function makeState(partial = {}) {
  return {
    version: 1,
    hooksPathOriginal:
      partial.hooksPathOriginal === undefined ? null : partial.hooksPathOriginal,
    selectedTools: partial.selectedTools || [],
    lastDoctor: partial.lastDoctor ?? null,
    hooksMode: partial.hooksMode ?? null,
    huskyLines: partial.huskyLines ?? null,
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
  if (!(v.version === 1 && hooks && tools && last)) return false;
  if (
    v.hooksMode != null &&
    v.hooksMode !== 'native' &&
    v.hooksMode !== 'husky'
  ) {
    return false;
  }
  if (v.huskyLines != null) {
    if (typeof v.huskyLines !== 'object' || Array.isArray(v.huskyLines)) {
      return false;
    }
  }
  return true;
}

function revParseAbs(cwd, flag) {
  const r = spawnSync(
    'git',
    ['rev-parse', '--path-format=absolute', flag],
    { cwd, encoding: 'utf8' },
  );
  if (r.status !== 0) return { ok: false, reason: 'not-git' };
  const lines = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length !== 1 || !isAbsolute(lines[0])) {
    return { ok: false, reason: 'path-format', detail: lines.join(' | ') || '(空)' };
  }
  return { ok: true, path: lines[0] };
}

function requireGitContext(cwd = process.cwd()) {
  const common = revParseAbs(cwd, '--git-common-dir');
  if (!common.ok) {
    if (common.reason === 'path-format') {
      process.stderr.write(
        '錯誤: git 版本過舊或不支援 --path-format=absolute（需 Git ≥ 2.31）。' +
          `取得的路徑不是單行絕對路徑: ${common.detail}\n`,
      );
      return { gitDir: null, workTree: null, code: 2 };
    }
    process.stderr.write(
      '錯誤: 目前目錄不是 git 儲存庫。請在 git 專案根目錄執行。\n',
    );
    return { gitDir: null, workTree: null, code: 1 };
  }
  const top = revParseAbs(cwd, '--show-toplevel');
  if (!top.ok) {
    process.stderr.write('錯誤: 無法解析工作樹頂層路徑。\n');
    return { gitDir: null, workTree: null, code: 1 };
  }
  return { gitDir: common.path, workTree: top.path, code: 0 };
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

function getHooksPath(cwd) {
  const r = spawnSync('git', ['config', '--get', 'core.hooksPath'], {
    cwd,
    encoding: 'utf8',
  });
  return r.status === 0 ? r.stdout.trim() : null;
}

function setHooksPath(cwd, value) {
  return spawnSync('git', ['config', 'core.hooksPath', value], {
    cwd,
    encoding: 'utf8',
  });
}

function unsetHooksPath(cwd) {
  return spawnSync('git', ['config', '--unset', 'core.hooksPath'], {
    cwd,
    encoding: 'utf8',
  });
}

function isHuskyPath(p) {
  return (
    p === '.husky' ||
    p === '.husky/_' ||
    (typeof p === 'string' &&
      (p.endsWith('/.husky') || p.endsWith('/.husky/_')))
  );
}

function isOurPath(p) {
  return p === HOOKS_REL || (typeof p === 'string' && p.endsWith(`/${HOOKS_REL}`));
}

function ensureNativeHookScripts(workTree) {
  const dir = join(workTree, HOOKS_REL);
  mkdirSync(dir, { recursive: true });
  for (const [name, phase] of [
    ['pre-commit', 'pre-commit'],
    ['pre-push', 'pre-push'],
  ]) {
    const path = join(dir, name);
    writeFileSync(path, `#!/bin/sh\nnode tools/agent-guard/hook.mjs ${phase}\n`, {
      mode: 0o755,
    });
    chmodSync(path, 0o755);
  }
}

function appendLine(filePath, line) {
  let cur = existsSync(filePath) ? readFileSync(filePath, 'utf8') : '#!/bin/sh\n';
  const lines = cur.split(/\r?\n/);
  if (lines.includes(line)) return false;
  if (!cur.endsWith('\n')) cur += '\n';
  writeFileSync(filePath, `${cur}${line}\n`);
  return true;
}

function removeExactLine(filePath, line) {
  if (!existsSync(filePath)) return;
  const next = readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l !== line)
    .join('\n');
  writeFileSync(filePath, next.endsWith('\n') ? next : `${next}\n`);
}

function installHooks(workTree, existing) {
  const current = getHooksPath(workTree);
  if (current && !isHuskyPath(current) && !isOurPath(current)) {
    process.stderr.write(
      `錯誤: core.hooksPath 已是其他工具（${current}），已停止，未改任何設定。\n`,
    );
    return { ok: false, code: 1 };
  }
  if (isHuskyPath(current)) {
    mkdirSync(join(workTree, '.husky'), { recursive: true });
    appendLine(join(workTree, '.husky', 'pre-commit'), LINE_PRE);
    appendLine(join(workTree, '.husky', 'pre-push'), LINE_PUSH);
    return {
      ok: true,
      state: makeState({
        ...existing,
        hooksPathOriginal: current,
        hooksMode: 'husky',
        huskyLines: { 'pre-commit': LINE_PRE, 'pre-push': LINE_PUSH },
      }),
    };
  }
  // native：未設定或已是本方案路徑
  const original =
    existing?.hooksMode === 'native'
      ? existing.hooksPathOriginal
      : current && isOurPath(current)
        ? existing?.hooksPathOriginal ?? null
        : null;
  if (!isOurPath(current)) setHooksPath(workTree, HOOKS_REL);
  ensureNativeHookScripts(workTree);
  return {
    ok: true,
    state: makeState({
      ...existing,
      hooksPathOriginal: original,
      hooksMode: 'native',
      huskyLines: null,
    }),
  };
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
  {
    id: 'hooks',
    label: 'git hook 設定',
    run(ctx) {
      if (!ctx.state?.hooksMode) {
        return { status: 'red', reason: '狀態檔缺少 hooksMode（請再跑 setup）' };
      }
      if (ctx.state.hooksMode === 'native') {
        if (!isOurPath(ctx.hooksPath)) {
          return {
            status: 'red',
            reason: `hooksPath 不符（目前: ${ctx.hooksPath ?? '(未設定)'}）`,
          };
        }
        for (const name of ['pre-commit', 'pre-push']) {
          const p = join(ctx.workTree, HOOKS_REL, name);
          if (!existsSync(p)) {
            return { status: 'red', reason: `缺少 hook 檔 ${name}` };
          }
          if (!(statSync(p).mode & 0o111)) {
            return { status: 'red', reason: `${name} 不可執行` };
          }
        }
        return { status: 'green', reason: 'native hooksPath 正常' };
      }
      if (ctx.state.hooksMode === 'husky') {
        for (const name of ['pre-commit', 'pre-push']) {
          const line = ctx.state.huskyLines?.[name];
          const p = join(ctx.workTree, '.husky', name);
          const body = existsSync(p) ? readFileSync(p, 'utf8') : '';
          if (!line || !body.split(/\r?\n/).includes(line)) {
            return { status: 'red', reason: `husky ${name} 缺少安裝行` };
          }
        }
        return { status: 'green', reason: 'husky 行正常' };
      }
      return { status: 'red', reason: `未知 hooksMode: ${ctx.state.hooksMode}` };
    },
  },
];

function printHuskyWarnings(env = process.env) {
  if (env.HUSKY != null && env.HUSKY !== '') {
    process.stdout.write(`[warn] 偵測到 HUSKY=${env.HUSKY}（僅警告，未修改）\n`);
  }
  const initSh = join(env.HOME || homedir(), '.config', 'husky', 'init.sh');
  if (existsSync(initSh)) {
    process.stdout.write(`[warn] 偵測到 ${initSh}（僅警告，未修改）\n`);
  }
}

function cmdSetup() {
  const { gitDir, workTree, code } = requireGitContext();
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
  const installed = installHooks(workTree, info.state && !info.shapeError ? info.state : null);
  if (!installed.ok) return installed.code;
  const next = installed.state;
  const prevRaw = existsSync(statePath(gitDir))
    ? readFileSync(statePath(gitDir), 'utf8')
    : null;
  const nextRaw = `${JSON.stringify(next, null, 2)}\n`;
  if (prevRaw !== nextRaw) writeStateAtomic(gitDir, next);
  process.stdout.write(`已安裝 agent-guard（mode=${next.hooksMode}）\n`);
  return 0;
}

function cmdDoctor() {
  const { gitDir, workTree, code } = requireGitContext();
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
    hooksPath: getHooksPath(workTree),
    workTree,
  };
  let ok = true;
  for (const check of DOCTOR_CHECKS) {
    const r = check.run(ctx);
    process.stdout.write(`[${r.status}] ${check.label}: ${r.reason}\n`);
    if (r.status !== 'green') ok = false;
  }
  printHuskyWarnings();
  return ok ? 0 : 1;
}

function cmdUninstall() {
  const { gitDir, workTree, code } = requireGitContext();
  if (!gitDir) return code;
  const dir = join(gitDir, 'agent-guard');
  if (!existsSync(dir)) {
    process.stdout.write('未安裝，無需移除\n');
    return 0;
  }
  const info = readState(gitDir);
  const st = info.state;
  if (st?.hooksMode === 'native') {
    const cur = getHooksPath(workTree);
    if (isOurPath(cur)) {
      if (st.hooksPathOriginal == null) unsetHooksPath(workTree);
      else setHooksPath(workTree, st.hooksPathOriginal);
    }
  } else if (st?.hooksMode === 'husky' && st.huskyLines) {
    removeExactLine(join(workTree, '.husky', 'pre-commit'), st.huskyLines['pre-commit']);
    removeExactLine(join(workTree, '.husky', 'pre-push'), st.huskyLines['pre-push']);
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
