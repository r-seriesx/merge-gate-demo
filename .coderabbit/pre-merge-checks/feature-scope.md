---
id: feature-scope
name: Feature scope
mode: warning
exclude:
  - "testdata/**"
  - "tools/**"
---

本 repo 的每個功能都有代號，格式：`F-` 加三位數字（例如 F-001）。程式檔第一行是行首註解 `// F-001`，標明它所屬的功能。測試名稱以 `@F-001` 開頭。路由寫在 src/routes/index.js，頁面入口在 src/ui/page.js 的 data-testid。

本版功能清單來自 Notion「Harness Sandbox」頁底下「Sandbox Database」內的 Release Hub。只讀這一個，不要讀其他頁面或其他同名資料庫。在其中找 Status 為 RD 的那一列，逐一打開它「本版修改功能」連到的功能頁，讀每頁的 KAP_功能代碼（不用 Name）。每個功能另有 KAP_變更核准，值為 待核准、已核准、移除已核准。

testdata/ 與 tools/ 底下是測試資料與工具，裡面的功能代號不屬於本版，一律忽略。

逐項檢查這個 PR 的 diff：

1. 新增的功能代號、路由或介面入口，其代號不在本版清單內 → Fail，列出該代號與檔案。
2. 被刪除或停用的功能程式碼、路由或入口，其功能的 KAP_變更核准不是「移除已核准」 → Fail，列出該功能與檔案。
3. 讀不到 Notion、找不到 Status 為 RD 的那一列、或 RD 的列不只一列 → Fail，說明是哪一種，不要猜清單內容。

沒有清單外新增，且所有被刪除或停用的功能都是「移除已核准」，才 Pass。
範例：清單為 F-101、F-102、F-103。PR 新增 F-004（不在清單）→ Fail。PR 刪除 F-102 但它不是「移除已核准」→ Fail。PR 刪除 F-003，且它是「移除已核准」→ 不因此 Fail。PR 只改 F-101、F-102、F-103 → Pass。

輸出裡不要貼 Notion 頁面路徑或工作區名稱，只寫版本代號、功能代號與檔案。
