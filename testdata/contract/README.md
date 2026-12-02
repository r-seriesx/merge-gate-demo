# 契約測試資料（contract）

`tools/guard` 用的夾具。資料夾名即案例名。

## JSON-only

檔案直接放 `<案例>/features.json` 與 `release.json`。

執行：`node tools/guard/guard.mjs testdata/contract/<案例>`

七條驗證指令對應：`valid`、`rule8-live-wrong-batch`、`dup-code`、`missing-key`、`extra-key`、`unknown-status`、`live-empty-entry`。

另有 `empty-ui-entries`（空 uiEntries 合法）、`bad-code-format`、`rule2-removed-not-approved`。

## head / base 樹

需掃原始碼的案例放最小樹於 `<案例>/head/`（比對時加 `<案例>/base/`）。

執行：`node tools/guard/guard.mjs <案例>/head [--base <案例>/base]`

`head` 內含 `features.json`、`release.json`，以及：

- `src/routes/index.js`：`{ method, path, handler }`
- `src/features/*.js`：第一行 `// F-001`
- `src/ui/page.js`：`data-testid="btn-a"`
- `tests/*.test.js`：測試名含 `@F-001`

規則 9 由測試注入 `--branch` 與 `--changed`，不靠真實 PR。

結束碼 1 的 stderr 必須同時含規則號與功能代碼。
