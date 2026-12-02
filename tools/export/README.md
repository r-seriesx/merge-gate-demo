# csv-to-features

把 Notion 匯出的 CSV 轉成 `features.json`。

## 用法

```bash
node tools/export/csv-to-features.mjs <csv> -o <out>
```

## 欄位對應

| CSV 欄 | Feature 鍵 |
| --- | --- |
| KAP_功能代碼 | code |
| Name | name |
| Status | status |
| KAP_入口 | entry |
| KAP_介面入口 | uiEntries |
| KAP_發布批次 | release |
| KAP_變更核准 | approval |

其餘欄位忽略。缺任一必要欄即失敗。Status：`Not Started` / `In progress` / `Review` → `規劃中`；`Released` → `已上線`；`Deprecated` → `已移除`；中文狀態原樣通過。

嚴格規則：只匯出 `KAP_功能代碼` trim 後非空的列（空或純空白略過）。非空代碼須完全符合 `F-` 加 ASCII 數字（`/^F-\d+$/`，不做 trim；前後空白仍失敗；全形數字不匹配）。`KAP_發布批次` 不可為空；`KAP_變更核准` 限 `待核准`／`已核准`／`移除已核准`；引號欄結束後下一個字元必須是逗號、換行或檔尾，否則失敗。引號內換行僅 `KAP_介面入口` 允許；其餘欄（含未對應欄）含換行時訊息為「含換行」；檔尾引號未收尾為「引號未收尾」。

## 結束碼

- `0`：成功，寫入 JSON 陣列（2 空白縮排，結尾換行）
- 非 `0`：失敗，原因寫到 stderr；不建立也不覆寫輸出檔
