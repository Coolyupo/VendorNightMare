# 驗收卡 v1 · task-107 Catalog 後端同步與資料

- 交付版本為 `b4b791c755a6ef215bf11656a993dfa22f376366` 加上 run 0127 審查通過的工作區差異。
- 在 repo 根目錄使用已備妥鎖定依賴與 Helm 的離線環境。操作指令與測試位置見 [操作與驗收說明](walkthrough-task-107.md)。

1. 執行 Rust workspace 測試與離線 E2E → 兩個指令皆 exit 0，Cargo 回報共 77 個測試通過，離線 E2E 包含 Catalog 詳情權限矩陣。
2. 執行來源同步與故障隔離測試 → 正常索引發布 template 與詳情，404／無效 YAML 有可辨識原因且保留先前資料，壞項目會列在 `SyncIncomplete` 訊息中，同一來源的正常 chart 仍可更新及剪枝。
3. 執行 6,000 版索引與剪枝前重查測試 → 同步成功，發布最新 10 版並保留 release 引用的舊版，該 release 仍可渲染。解除引用再同步後只剩 10 版，同步中新增的引用也能保護舊版。
4. 檢查 CatalogTemplate schema 並執行內容分離測試 → Template 無 README 或預設 values 欄位。200 KiB README 由 CatalogChartDetail 回傳，內容仍為有效 UTF-8、最多 131,072 bytes，且有 `readmeTruncated: true`。
5. 在暫存目錄重新產生 CRD 並比較兩處部署副本，再比對相依檔 → 兩處 CRD 均與產生結果完全一致，Cargo manifests 與 lockfile 無差異，檢查結束後暫存目錄清除。

Owner 逐條記錄執行指令、實際輸出與判定。例如「第 3 條通過，6,000 版索引留下最新 10 版加上引用中的舊版，解除引用後剩 10 版」。
