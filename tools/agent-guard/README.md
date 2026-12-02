# agent-guard CLI

本機 agent 防護命令列骨架（C-1）。`node tools/agent-guard/cli.mjs <subcommand>`

| 子命令 | 說明 |
| --- | --- |
| `setup` | 寫入 `<git-common-dir>/agent-guard/state.json` |
| `doctor` | 唯讀檢查是否已安裝 |
| `uninstall` | 刪除 agent-guard 狀態目錄 |
| `init` | 尚未實作（C-3） |

結束碼：0 成功／`--help`／uninstall 未安裝；1 doctor 紅／setup 非 git；2 用法／`init`／損毀或 `state.json` 為目錄。

狀態路徑：`git rev-parse --path-format=absolute --git-common-dir`。
