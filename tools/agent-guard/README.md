# agent-guard CLI

本機 agent 防護工具的命令列骨架（C-1）。

## 用法

```bash
node tools/agent-guard/cli.mjs <subcommand>
```

## 子命令

| 子命令 | 說明 |
| --- | --- |
| `setup` | 在 `<git-dir>/agent-guard/state.json` 寫入最小狀態 |
| `doctor` | 唯讀檢查是否已安裝（有有效 state.json） |
| `uninstall` | 刪除 `.git/agent-guard/` |
| `init` | 尚未實作（C-3 才產出專案層 hook 檔） |

## 結束碼

| 碼 | 情境 |
| --- | --- |
| 0 | 成功、`--help`／`-h`、uninstall 時未安裝 |
| 1 | doctor 未安裝或檢查紅燈、setup 不在 git 儲存庫 |
| 2 | 無／未知子命令、`init` 尚未實作 |

## 狀態檔

路徑由 `git rev-parse --git-dir` 解析，僅寫入該儲存庫的 `.git/agent-guard/state.json`。
