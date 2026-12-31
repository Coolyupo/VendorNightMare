# 驗收卡 v1 · task-109 部署、dev 範例與 build 腳本

- 交付版本為 `4de6f0404d99694866df132e7803dd466e4ab69e` 加上 run 0142 審查通過的工作區差異。
- 從 repo 根目錄執行，以 Helm 本機渲染、測試替身與 Chromium 模擬模式驗收。[操作與驗收說明](walkthrough-task-109.md)

1. 分別渲染預設、啟用 Ingress 且指定主機、以及完整 TLS 設定 → 預設無 Ingress。指定主機時自動附加 HTTPS origin、保留原有 origin 與 Secure cookie，並使用預設 IngressClass。完整設定呈現指定的 class、annotations 與 TLS Secret。
2. 渲染缺 host、HTTP/TLS 衝突及明確啟用 HTTP 的設定，再做 client dry-run → 前兩種各以非 0 結束並指出衝突欄位。HTTP 測試模式附加 HTTP origin、關閉 Secure cookie，安裝說明顯示明文傳輸警告。
3. 執行 `dev-owner.yaml` 的 schema、密碼與 controller 測試 → 範例只含雜湊密碼，正確密碼可驗證，錯誤密碼被拒。使用者只在 `dev` namespace 綁定 `admin`，預設 Helm 渲染沒有範例帳號。
4. 用假 Docker 從 repo 外執行建置情境 → 預設三個 image 依序建置，gateway 帶 `BUILD_WEB=true`，成功時印出 push 與 Helm 指令。指定單一元件只建置該元件，第二個建置失敗時即停止，help 不觸發建置。
5. 執行版本守門與全 phase 共通檢查 → Helm 接受 1.37／1.38 且拒絕 1.36，preflight image 為 `alpine/kubectl:1.38.0`。E2E 守門接受 1.37／1.38 並拒絕 1.36／1.39。前端、Rust、離線 E2E 都 exit 0，相依及 CRD 比對無差異。

Owner 逐條記錄指令、實際輸出與判定。例如「第 2 條通過，缺 host 及 TLS 衝突都失敗，HTTP 設定印出明文傳輸警告」。
