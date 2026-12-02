# agent-guard CLI

本機 agent 防護命令列（C-1／C-2）。`node tools/agent-guard/cli.mjs <subcommand>`

| 子命令 | 說明 |
| --- | --- |
| `setup` | 寫狀態檔，並安裝 git hook（native `core.hooksPath` 或 husky 加行） |
| `doctor` | 唯讀檢查安裝與 hook（含內容逐位元／執行位元／行為自檢）；`HUSKY`／`~/.config/husky/init.sh` 僅警告 |
| `uninstall` | 只還原本工具寫過的 hooksPath 或 husky 檔／行，並刪狀態目錄 |
| `init` | 尚未實作（C-3） |

結束碼：0 成功／`--help`／uninstall 未安裝；1 doctor 紅／setup 非 git 或外來／空 hooksPath／husky 唯讀；2 用法／`init`／損毀狀態／`state.json` 為目錄／舊 git。

## 狀態與 git 版本

**最低 Git 版本：2.31**（需 `rev-parse --path-format=absolute`；見 [Git 2.31 RelNotes](https://github.com/git/git/blob/master/Documentation/RelNotes/2.31.0.adoc)、[git-rev-parse](https://git-scm.com/docs/git-rev-parse)）。輸出不是單行絕對路徑時結束碼 2、不寫檔。

狀態路徑：`git rev-parse --path-format=absolute --git-common-dir` 下的 `agent-guard/state.json`。

**多 worktree**：共用同一份狀態檔與同一個 `core.hooksPath`（掛在 common dir／共用設定），這是設計，不是疏漏。

## 需要的專案檔

根目錄必須有 `features.json` 與 `release.json`（與 CI `gate`／`tools/guard/guard.mjs` 相同契約）。缺少或格式不符時，hook 會把 guard 的錯誤訊息原樣轉出並以非零結束碼擋下，不會靜默放行。

## git hook

- 無 `core.hooksPath`：設為 `tools/agent-guard/git-hooks`（POSIX `#!/bin/sh` 單行呼叫 `hook.mjs`；`pre-push` 傳入 `"$1"` remote 名）。
- local 已是本方案路徑：視為 preexisting，狀態檔記 `preexisting: true`，`uninstall` 不 unset。
- husky（`.husky`／`.husky/_`）：不覆寫 hooksPath；建立或追加安裝行、補執行位元；狀態檔保存原檔位元組快照以便還原。
- 空字串／空白 hooksPath，或其他工具路徑：停止，結束碼 1，零改動。

### 繞過與補強

`git commit --no-verify`／`git push --no-verify`，以及 `HUSKY=0`，都可以繞過 git hook。本層不是唯一防線：C-3 的 agent hook 與 CI `gate` 會補強。

### 首次 commit（尚無 HEAD）

全新 repo 第一次 commit 時還沒有 `HEAD`，`pre-commit` 需要 base 樹會結束碼 2 並說明原因（不會靜默放行）。處理方式：先建立不含違規變更的初始 commit（可暫時 `git commit --no-verify` 只用於真正的空根提交），之後即可正常使用 hook；或先完成 C-3／依賴 CI gate。

### pre-push base

有 remote tip 時以 `merge-base(local, remoteSha)` 為 base。新分支（remoteSha 全零）依序：`refs/remotes/<remote>/HEAD` → `<remote>/main` → `<remote>/master` → 掃描 `refs/remotes/<remote>/*` 取最遠 merge-base → `local^` → 再沒有才 head-only。`<remote>` 來自 git 傳入 hook 的第一個參數。

root commit（無父提交）只跑 `guard.mjs <headDir>`（不帶 `--base`）。

Windows 原生（無 Git Bash）下 `#!/bin/sh` 入口能否執行：**未查證**（C-4）。
