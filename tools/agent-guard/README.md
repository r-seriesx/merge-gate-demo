# agent-guard CLI

本機 agent 防護命令列（C-1／C-2）。`node tools/agent-guard/cli.mjs <subcommand>`

| 子命令 | 說明 |
| --- | --- |
| `setup` | 寫狀態檔，並安裝 git hook（native `core.hooksPath` 或 husky 加行） |
| `doctor` | 唯讀檢查安裝與 hook；`HUSKY`／`~/.config/husky/init.sh` 僅警告 |
| `uninstall` | 只還原本工具寫過的 hooksPath 或 husky 行，並刪狀態目錄 |
| `init` | 尚未實作（C-3） |

結束碼：0 成功／`--help`／uninstall 未安裝；1 doctor 紅／setup 非 git 或外來 hooksPath；2 用法／`init`／損毀狀態／`state.json` 為目錄／舊 git。

## 狀態與 git 版本

狀態路徑：`git rev-parse --path-format=absolute --git-common-dir`（需 Git ≥ 2.31；見 [Git 2.31 RelNotes](https://github.com/git/git/blob/master/Documentation/RelNotes/2.31.0.adoc)、[git-rev-parse](https://git-scm.com/docs/git-rev-parse)）。輸出不是單行絕對路徑時結束碼 2、不寫檔。

多個 worktree 共用同一份狀態檔與同一個 `core.hooksPath`（掛在 common dir／共用設定），這是設計。

## git hook

- 無 `core.hooksPath`：設為 `tools/agent-guard/git-hooks`（POSIX `#!/bin/sh` 單行呼叫 `hook.mjs`）。
- husky（`.husky`／`.husky/_`）：不覆寫 hooksPath，只在 `pre-commit`／`pre-push` 各加一行。
- 其他 hooksPath：停止，結束碼 1。

`pre-push`：有 remote／父提交時以 merge-base 為 base；新分支優先 `origin/HEAD`→`origin/main`→`origin/master`；root commit（無父提交）只跑 `guard.mjs <headDir>`（不帶 `--base`）。

Windows 原生（無 Git Bash）下 `#!/bin/sh` 入口能否執行：**未查證**（C-4）。
