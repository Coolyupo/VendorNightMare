# task-002 聚合 API Server 交接

2026-12-28 · Implementer astra · HANDOFF run 0008 · 驗收卡 v2

neon 於 run 0007 審查 HEAD `1cfdcc8` 加第二輪工作區差異，結論為 APPROVED，無未解 Major。第一輪 M1 涉及聚合層探測時只帶 proxy 憑證的情境。修正後 discovery 可回應此探測，資源路由仍要求使用者身分並執行 SAR。[第二輪複審](../02-peer-review/neon-review-task-002-round-2.md)

## Owner 驗收步驟

依[驗收卡 v2](cards-task-002.md)執行三組指令，逐項記錄實際輸出、退出碼與判定。

1. 離線腳本使用正式 TLS listener 的交握與 HTTP 處理程式，將 kube-rs 連到記憶體內的測試後端。查看六組測試結果與請求狀態碼。projects 測試會讀回新 namespace 的標籤；profile 測試會讀回偏好與憑證 Secret，並比較拒絕請求前後的儲存內容。有 loopback 權限時腳本也啟動 mock server，以 curl 查詢。
2. Helm 腳本分別渲染啟用與停用設定。檢查 ServiceAccount 綁定所取得的 Secret 權限、self-service 角色及三個 APIService 的服務參照。指令只在本機渲染。
3. 從 workspace 根目錄重跑格式、全 targets lint 與鎖定依賴的測試。將實際結果與卡片的三個 crate 計數比對。

## 驗證範圍與後續

實作位於 `crates/platform-apiserver/`，部署模板位於 `deploy/helm/platform-suite/templates/apiserver/`。Reviewer 已獨立通過 6 組 duplex 測試及 13 筆 TCP/TLS curl 檢查。Implementer 的沙箱禁止綁定 loopback，當時只執行 duplex 分支。[實作測試紀錄](../04-testing/astra-report-task-002-round-2.md)

依 Owner 於 run 0003 的裁示，實機安裝、bootstrap-certs 寫入、三個 APIService 的 Available=True 與 kubectl impersonation 留待 task-007。當前階段已登記 REVIEWED，USER VERIFIED 由 Owner 於 ACCEPT 階段依驗收卡執行結果裁定。
