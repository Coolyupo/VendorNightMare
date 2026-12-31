# 驗收卡 v1 · task-104 Workloads 的儲存與設定

- 交付版本為 `787fe1932a2b55d8c52b0f77fee4794c41eb8a52` 加上 run 0102 審查通過的工作區差異。
- 在 `web/` 執行 `npm run dev:mock`，以 Chromium 開啟 Vite 提供的本機網址。模擬帳號 `admin`、`dev`、`alice` 的密碼皆與帳號相同。[操作與驗收說明](walkthrough-task-104.md)

1. 以 `admin` 開啟 Workloads，篩選 `team-a` 後逐一開啟四個新分頁，再切到單一專案看 Volumes → 七個分頁依序為 Deployments、Pods、Autoscaling、Volume Claims、Volumes、ConfigMaps、Secrets，欄位齊全且沒有 API 版本或群組字樣。篩選值保留，Volumes 沒有 Namespace 欄，三個 PV 不隨篩選或專案改變。
2. 以 `admin` 開啟 Pending 的 `waiting`，再由 `data` 的 PV 名稱開啟 PV 並連回 PVC。改以 `dev` 查看 PVC 並直接開啟 `/workloads/volumes` → `waiting` 的 PV 為 `—`，詳情有 ProvisioningFailed 事件，往返連結開啟正確物件。`dev` 的 PV 名稱是純文字，直連顯示 Access denied，且沒有 PV 或跨 namespace 的讀取請求。
3. 以 `admin` 開啟 ConfigMap `settings` 與 Secret `credentials`，揭露 password、關閉再開，再按 YAML。最後以 `alice` 登入 → ConfigMap 顯示文字，二進位只顯示大小。Secret 清單回應沒有值，揭露時只出現該值，重開恢復遮蔽，YAML 先出現警告且取消時不讀取。網址、瀏覽器儲存空間與 console 沒有該值。`alice` 沒有 Secrets 分頁，也沒有錯誤訊息。
4. 以 `admin` 在 All namespaces 對 PVC、PV、ConfigMap、Secret 各建立、編輯 YAML、刪除一次 → 十二項操作都成功且清單更新。建立 namespaced 資源未選 namespace 時 Continue 停用，刪除名稱不符時 Delete 停用。
5. 執行說明中的前端指令與相依檔比對，檢視截圖 → 各指令 exit 0，瀏覽器檢查印出 8 行 PASS，1440px 和 390px 的 Dark／Light 畫面沒有整頁水平溢出。

Owner 逐條記錄實際指令或操作、觀察與判定。
