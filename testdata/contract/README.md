# 契約測試資料（contract）

`tools/guard` 用的夾具。資料夾名即案例名。

## JSON-only

檔案直接放 `<案例>/features.json` 與 `release.json`。

執行：`node tools/guard/guard.mjs testdata/contract/<案例>`

七條驗證指令對應：`valid`、`rule8-live-wrong-batch`、`dup-code`、`missing-key`、`extra-key`、`unknown-status`、`live-empty-entry`。

另有 `empty-ui-entries`（空 uiEntries 合法）、`bad-code-format`、`rule2-removed-not-approved`。

規則 2（`--base`）：base 已上線的代碼，head 必須仍是已上線，或「已移除＋移除已核准」。降為規劃中、默刪、或已移除但未核准，一律結束碼 1。

`live-empty-entry` 是契約錯誤（結束碼 2），不是規則 1（結束碼 1）。

## head / base 樹

需掃原始碼的案例放最小樹於 `<案例>/head/`（比對時加 `<案例>/base/`）。

執行：`node tools/guard/guard.mjs <案例>/head [--base <案例>/base]`

`head` 內含 `features.json`、`release.json`，以及：

- `src/routes/index.js`：`{ method, path, handler }`
- `src/features/*.js`：第一行 `// F-001`
- `src/ui/page.js`：`data-testid="btn-a"`
- `tests/*.test.js`：測試名含 `@F-001`

無 `src/` 時略過樹規則（1、3–7）。規則 1／7 的 `@F-xxx` 與規則 7 入口 id 皆以單字邊界比對（後面不得接字母數字），故 `@F-0010` 不能滿足 `F-001`，`btn-ab` 不能滿足 `btn-a`。掃路由與測試前會剝除 `//` 與 `/* */` 註解，但保留字串內的 `//`。

路由以平衡括號取出每一層物件的本層 `method`／`path`（順序不限、中間可有其他屬性），`method` 正規成大寫後與 `entry` 比對。

掃描器是文字比對，不是 AST。已知限制：字串或模板字串內的假測試／假路由、以及 `describe.skip`、`{ skip: true }`、`{ todo: true }` 會被當成有效而放行；正則字面值含大括號（例如 `handler: /{/`）不保證正確解析，但不得造成掃描死循環。

規則 9：`--changed` 每行一個相對路徑；`--branch` 從分支名取出所有 `F-\d+` 作為點名代碼。只檢查 `src/features/*.js`；根目錄契約檔與 `testdata/` 不納入。不靠真實 PR。

`--base`／`--branch`／`--changed` 缺值、只給其一、或指向不存在的路徑時結束碼 2。CRLF 與 LF 判定相同。

結束碼 1 的 stderr 必須同時含規則號與功能代碼，且不得出現其他規則號。結束碼 2 的訊息應對症：重複不得寫「缺」，缺鍵不得寫「重複」。
