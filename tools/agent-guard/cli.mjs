#!/usr/bin/env node
/** agent-guard：node tools/agent-guard/cli.mjs <setup|doctor|uninstall|init> */
import { spawnSync } from 'node:child_process';
import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const HOOKS_REL = 'tools/agent-guard/git-hooks';
const LINE_PRE = 'node tools/agent-guard/hook.mjs pre-commit';
const LINE_PUSH = 'node tools/agent-guard/hook.mjs pre-push "$1"';
const NATIVE_PRE = `#!/bin/sh\n${LINE_PRE}\n`;
const NATIVE_PUSH = `#!/bin/sh\n${LINE_PUSH}\n`;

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
    preexisting: partial.preexisting ?? false,
    hooksPathSet: partial.hooksPathSet ?? null,
    huskyFiles: partial.huskyFiles ?? null,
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

/** @returns {{ present: boolean, raw: string|null }} */
function getLocalHooksPath(cwd) {
  const r = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], {
    cwd,
    encoding: 'utf8',
  });
  if (r.status !== 0) return { present: false, raw: null };
  return { present: true, raw: r.stdout.replace(/\n$/, '').replace(/\r$/, '') };
}

function getHooksPath(cwd) {
  const r = spawnSync('git', ['config', '--get', 'core.hooksPath'], {
    cwd,
    encoding: 'utf8',
  });
  if (r.status !== 0) return null;
  return r.stdout.replace(/\n$/, '').replace(/\r$/, '');
}

function setHooksPath(cwd, value) {
  return spawnSync('git', ['config', '--local', 'core.hooksPath', value], {
    cwd,
    encoding: 'utf8',
  });
}

function unsetHooksPath(cwd) {
  return spawnSync('git', ['config', '--local', '--unset', 'core.hooksPath'], {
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

/** 完整字串或解析後絕對路徑相等；不再用結尾比對 */
function pathEquals(a, b, workTree) {
  if (a == null || b == null) return false;
  if (a === b) return true;
  const absA = isAbsolute(a) ? a : join(workTree, a);
  const absB = isAbsolute(b) ? b : join(workTree, b);
  return absA === absB;
}

function isOurHooksPath(p, workTree) {
  return pathEquals(p, HOOKS_REL, workTree);
}

function contentMatchesStandard(actual, expected) {
  const a = String(actual).replace(/\n$/, '');
  const e = String(expected).replace(/\n$/, '');
  return a === e;
}

function ensureNativeHookScripts(workTree) {
  const dir = join(workTree, HOOKS_REL);
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of [
    ['pre-commit', NATIVE_PRE],
    ['pre-push', NATIVE_PUSH],
  ]) {
    const path = join(dir, name);
    writeFileSync(path, body, { mode: 0o755 });
    chmodSync(path, 0o755);
  }
}

function detectEol(buf) {
  const s = buf.toString('utf8');
  return s.includes('\r\n') ? '\r\n' : '\n';
}

function splitLinesKeep(text) {
  // 保留最後一個空段（檔案以換行結尾時）
  return text.split(/\r?\n/);
}

function fileHasExactLine(text, line) {
  return splitLinesKeep(text).includes(line);
}

/**
 * 追加一行；尊重 CRLF／無結尾換行。若已有完全相同的行則不動。
 * @returns {{ changed: boolean, created: boolean }}
 */
function appendOurLine(filePath, line) {
  if (!existsSync(filePath)) {
    writeFileSync(filePath, `#!/bin/sh\n${line}\n`, { mode: 0o755 });
    return { changed: true, created: true };
  }
  const buf = readFileSync(filePath);
  const text = buf.toString('utf8');
  if (fileHasExactLine(text, line)) {
    return { changed: false, created: false };
  }
  const eol = detectEol(buf);
  const needsLead = buf.length > 0 && buf[buf.length - 1] !== 0x0a;
  const addition = Buffer.from(`${needsLead ? eol : ''}${line}${eol}`, 'utf8');
  writeFileSync(filePath, Buffer.concat([buf, addition]));
  return { changed: true, created: false };
}

/** 只刪我們那一行（含其行尾）；盡量保留其餘位元組結構 */
function removeOurLineBytes(filePath, line) {
  if (!existsSync(filePath)) return;
  const buf = readFileSync(filePath);
  const text = buf.toString('utf8');
  const eol = detectEol(buf);
  const parts = text.split(/\r?\n/);
  const next = parts.filter((l) => l !== line);
  // 還原：若原文以換行結尾，parts 最後為 ''；filter 後仍應保留結尾換行
  const endedWithEol = text.endsWith('\n');
  let out = next.join(eol);
  if (endedWithEol) {
    if (!out.endsWith('\n')) out += eol === '\r\n' ? '\r\n' : '\n';
  } else if (out.endsWith('\r\n')) {
    out = out.slice(0, -2);
  } else if (out.endsWith('\n')) {
    out = out.slice(0, -1);
  }
  writeFileSync(filePath, Buffer.from(out, 'utf8'));
}

function canWrite(path) {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function ensureHuskyWritable(workTree) {
  const dir = join(workTree, '.husky');
  mkdirSync(dir, { recursive: true });
  if (!canWrite(dir)) {
    process.stderr.write(`錯誤: .husky 目錄不可寫，已停止，未改任何設定。\n`);
    return false;
  }
  for (const name of ['pre-commit', 'pre-push']) {
    const p = join(dir, name);
    if (existsSync(p) && !canWrite(p)) {
      process.stderr.write(
        `錯誤: .husky/${name} 唯讀或不可寫，已停止，未改任何設定。\n`,
      );
      return false;
    }
  }
  return true;
}

function installHusky(workTree, existing, hooksPathValue) {
  if (!ensureHuskyWritable(workTree)) return { ok: false, code: 1 };

  const huskyFiles = {};
  for (const [name, line] of [
    ['pre-commit', LINE_PRE],
    ['pre-push', LINE_PUSH],
  ]) {
    const p = join(workTree, '.husky', name);
    const existed = existsSync(p);
    const originalBytes = existed ? readFileSync(p) : null;
    const originalMode = existed ? statSync(p).mode : null;
    appendOurLine(p, line);
    // git 忽略無執行位元的 hook；建立或補上
    chmodSync(p, (statSync(p).mode | 0o111) & 0o7777);
    huskyFiles[name] = {
      existed,
      createdByUs: !existed,
      originalBase64: originalBytes ? originalBytes.toString('base64') : null,
      originalMode,
      line,
      afterInstallBase64: readFileSync(p).toString('base64'),
      afterInstallMode: statSync(p).mode,
    };
  }

  return {
    ok: true,
    state: makeState({
      ...existing,
      hooksPathOriginal: hooksPathValue,
      hooksMode: 'husky',
      huskyLines: { 'pre-commit': LINE_PRE, 'pre-push': LINE_PUSH },
      huskyFiles,
      preexisting: false,
      hooksPathSet: hooksPathValue,
    }),
  };
}

function installHooks(workTree, existing) {
  const local = getLocalHooksPath(workTree);
  const effective = getHooksPath(workTree);

  // 空字串／空白：視為已設定且不是我們
  const candidate = local.present ? local.raw : effective;
  if (candidate != null && String(candidate).trim() === '') {
    process.stderr.write(
      '錯誤: core.hooksPath 為空字串或空白（已設定且不是本方案），已停止，未改任何設定。\n',
    );
    return { ok: false, code: 1 };
  }

  const current = local.present ? local.raw : effective;

  if (current && isHuskyPath(current)) {
    return installHusky(workTree, existing, current);
  }

  if (current && !isOurHooksPath(current, workTree)) {
    process.stderr.write(
      `錯誤: core.hooksPath 已是其他工具（${current}），已停止，未改任何設定。\n`,
    );
    return { ok: false, code: 1 };
  }

  // native：未設定，或本來就是本方案路徑
  const alreadyOurs = current != null && isOurHooksPath(current, workTree);
  let preexistingFinal = false;
  if (alreadyOurs) {
    if (existing?.hooksMode === 'native' && existing.hooksPathSet != null) {
      preexistingFinal = !!existing.preexisting;
    } else {
      // 使用者本來就設成我們的路徑
      preexistingFinal = true;
    }
  }

  const original =
    existing?.hooksMode === 'native'
      ? existing.hooksPathOriginal
      : null;

  if (!alreadyOurs) {
    setHooksPath(workTree, HOOKS_REL);
  }
  ensureNativeHookScripts(workTree);
  const setValue = alreadyOurs ? current : HOOKS_REL;

  return {
    ok: true,
    state: makeState({
      ...existing,
      hooksPathOriginal: preexistingFinal ? current : original,
      hooksMode: 'native',
      huskyLines: null,
      huskyFiles: null,
      preexisting: preexistingFinal,
      hooksPathSet: setValue,
    }),
  };
}

function buildMinimalLiveTree(dir) {
  mkdirSync(join(dir, 'src/routes'), { recursive: true });
  mkdirSync(join(dir, 'src/features'), { recursive: true });
  mkdirSync(join(dir, 'src/ui'), { recursive: true });
  mkdirSync(join(dir, 'tests'), { recursive: true });
  writeFileSync(
    join(dir, 'features.json'),
    '[{"code":"F-001","name":"功能 A","status":"已上線","entry":"GET /api/a","uiEntries":["btn-a"],"release":"R1","approval":"已核准"}]\n',
  );
  writeFileSync(join(dir, 'release.json'), '{"current":"R1"}\n');
  writeFileSync(
    join(dir, 'src/routes/index.js'),
    "export const routes = [{ method: 'GET', path: '/api/a', handler: featureA }];\n",
  );
  writeFileSync(join(dir, 'src/features/a.js'), '// F-001\nexport function featureA() {}\n');
  writeFileSync(
    join(dir, 'src/ui/page.js'),
    'export const page = `<button data-testid="btn-a">A</button>`;\n',
  );
  writeFileSync(join(dir, 'tests/a.test.js'), "test('@F-001 renders btn-a', () => {});\n");
}

function buildSilentDeleteTree(dir) {
  mkdirSync(join(dir, 'src/routes'), { recursive: true });
  mkdirSync(join(dir, 'src/features'), { recursive: true });
  mkdirSync(join(dir, 'src/ui'), { recursive: true });
  mkdirSync(join(dir, 'tests'), { recursive: true });
  writeFileSync(join(dir, 'features.json'), '[]\n');
  writeFileSync(join(dir, 'release.json'), '{"current":"R1"}\n');
  writeFileSync(join(dir, 'src/routes/index.js'), '// empty\n');
}
function gitQuiet(cwd, args) {
  return spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'agent-guard-doctor',
      GIT_AUTHOR_EMAIL: 'doctor@local',
      GIT_COMMITTER_NAME: 'agent-guard-doctor',
      GIT_COMMITTER_EMAIL: 'doctor@local',
    },
  });
}

function runBehaviorSelfCheck(workTree) {
  const hookSrc = join(workTree, 'tools/agent-guard/hook.mjs');
  const guardSrc = join(workTree, 'tools/guard/guard.mjs');
  if (!existsSync(hookSrc)) {
    return { status: 'red', reason: '缺少 tools/agent-guard/hook.mjs' };
  }
  if (!existsSync(guardSrc)) {
    return { status: 'red', reason: '缺少 tools/guard/guard.mjs' };
  }
  const tmp = mkdtempSync(join(tmpdir(), 'ag-doctor-'));
  try {
    if (gitQuiet(tmp, ['init']).status !== 0) {
      return { status: 'red', reason: '行為自檢無法 init 暫存庫' };
    }
    gitQuiet(tmp, ['config', 'user.email', 'doctor@local']);
    gitQuiet(tmp, ['config', 'user.name', 'doctor']);
    mkdirSync(join(tmp, 'tools/agent-guard'), { recursive: true });
    mkdirSync(join(tmp, 'tools/guard'), { recursive: true });
    cpSync(hookSrc, join(tmp, 'tools/agent-guard/hook.mjs'));
    cpSync(guardSrc, join(tmp, 'tools/guard/guard.mjs'));

    buildMinimalLiveTree(tmp);
    gitQuiet(tmp, ['add', '-A']);
    if (gitQuiet(tmp, ['commit', '-m', 'live']).status !== 0) {
      return { status: 'red', reason: '行為自檢無法建立合規 HEAD' };
    }

    writeFileSync(join(tmp, 'note.txt'), 'n\n');
    gitQuiet(tmp, ['add', 'note.txt']);
    const ok = spawnSync(
      process.execPath,
      [join(tmp, 'tools/agent-guard/hook.mjs'), 'pre-commit'],
      { cwd: tmp, encoding: 'utf8' },
    );
    if (ok.status !== 0) {
      return {
        status: 'red',
        reason: `合規 fixture 應結束碼 0，得到 ${ok.status}`,
      };
    }

    buildSilentDeleteTree(tmp);
    gitQuiet(tmp, ['add', '-A']);
    const bad = spawnSync(
      process.execPath,
      [join(tmp, 'tools/agent-guard/hook.mjs'), 'pre-commit'],
      { cwd: tmp, encoding: 'utf8' },
    );
    if (bad.status === 0) {
      return { status: 'red', reason: '違規 fixture（靜默刪除）被放行' };
    }
    return { status: 'green', reason: '合規 0／違規非零' };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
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
  {
    id: 'hooks',
    label: 'git hook 設定',
    run(ctx) {
      if (!ctx.state?.hooksMode) {
        return { status: 'red', reason: '狀態檔缺少 hooksMode（請再跑 setup）' };
      }
      if (ctx.state.hooksMode === 'native') {
        const expected = ctx.state.hooksPathSet || HOOKS_REL;
        if (!pathEquals(ctx.hooksPath, expected, ctx.workTree)) {
          return {
            status: 'red',
            reason: `hooksPath 不符（目前: ${ctx.hooksPath ?? '(未設定)'}）`,
          };
        }
        for (const [name, standard] of [
          ['pre-commit', NATIVE_PRE],
          ['pre-push', NATIVE_PUSH],
        ]) {
          const p = join(ctx.workTree, HOOKS_REL, name);
          if (!existsSync(p)) {
            return { status: 'red', reason: `缺少 hook 檔 ${name}` };
          }
          if (!(statSync(p).mode & 0o111)) {
            return { status: 'red', reason: `${name} 不可執行` };
          }
          const body = readFileSync(p, 'utf8');
          if (!contentMatchesStandard(body, standard)) {
            return {
              status: 'red',
              reason: `${name} 內容與標準不符`,
            };
          }
        }
        return { status: 'green', reason: 'native hooksPath／內容正常' };
      }
      if (ctx.state.hooksMode === 'husky') {
        for (const name of ['pre-commit', 'pre-push']) {
          const line = ctx.state.huskyLines?.[name];
          const p = join(ctx.workTree, '.husky', name);
          if (!existsSync(p)) {
            return { status: 'red', reason: `缺少 husky ${name}` };
          }
          if (!(statSync(p).mode & 0o111)) {
            return { status: 'red', reason: `husky ${name} 缺少執行位元` };
          }
          const body = readFileSync(p, 'utf8');
          if (!line || !fileHasExactLine(body, line)) {
            return { status: 'red', reason: `husky ${name} 缺少安裝行` };
          }
        }
        return { status: 'green', reason: 'husky 行／執行位元正常' };
      }
      return { status: 'red', reason: `未知 hooksMode: ${ctx.state.hooksMode}` };
    },
  },
  {
    id: 'behavior',
    label: 'hook 行為自檢',
    run(ctx) {
      if (!ctx.state) return { status: 'red', reason: '未安裝，跳過自檢' };
      return runBehaviorSelfCheck(ctx.workTree);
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
  const installed = installHooks(
    workTree,
    info.state && !info.shapeError ? info.state : null,
  );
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

function uninstallHusky(workTree, st) {
  for (const name of ['pre-commit', 'pre-push']) {
    const p = join(workTree, '.husky', name);
    const snap = st.huskyFiles?.[name];
    const line = snap?.line || st.huskyLines?.[name];
    if (!snap) {
      if (line) removeOurLineBytes(p, line);
      continue;
    }
    const after = Buffer.from(snap.afterInstallBase64, 'base64');
    const current = existsSync(p) ? readFileSync(p) : null;
    const unchanged =
      current != null && Buffer.compare(current, after) === 0;
    if (unchanged) {
      if (snap.createdByUs || !snap.existed) {
        unlinkSync(p);
      } else {
        writeFileSync(p, Buffer.from(snap.originalBase64, 'base64'));
        if (snap.originalMode != null) {
          chmodSync(p, snap.originalMode & 0o7777);
        }
      }
    } else if (current && line) {
      removeOurLineBytes(p, line);
    }
  }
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
    const ours = st.hooksPathSet || HOOKS_REL;
    // 是否為自己寫的：只看狀態檔記錄的確切值（或絕對路徑相等）
    if (pathEquals(cur, ours, workTree)) {
      if (st.preexisting) {
        // 使用者本來就有，不 unset
      } else if (st.hooksPathOriginal == null) {
        unsetHooksPath(workTree);
      } else {
        setHooksPath(workTree, st.hooksPathOriginal);
      }
    }
  } else if (st?.hooksMode === 'husky') {
    uninstallHusky(workTree, st);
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
