# 驗收卡 v1 · task-103 Workloads 視野與核心分頁

- 交付版本為 `69236ade5a64e8253d986cb4baf2433ed3ff9fff` 加上 run 0095 審查通過的工作區差異。
- 在 `web/` 執行 `npm run dev:mock`，以 Chromium 開啟 Vite 提供的本機網址。模擬帳號 `admin`、`dev`、`alice` 的密碼皆與帳號相同。[操作與驗收說明](walkthrough-task-103.md)

1. 以 `admin` 開啟 Workloads，篩選 `team-a` 後切換分頁，再切至單一專案。改以 `dev` 登入，並執行非 admins 群組的權限測試 → admin 預設 All namespaces 且有 Namespace 欄，換頁保留篩選，單一專案只列該專案。dev 只見 `dev` 且請求限於其專案。測試帳號取得全叢集 Pod 清單權限後也能使用全叢集視野。
2. 比對 `team-a` 的 Deployment `web` 與 Autoscaling 的 `web-hpa`，再開啟 `web` 詳細資料 → 兩頁顯示目前 3 個、範圍 2–5、CPU 60% / 80%。詳細資料只列出 `web-old`、`web-current` 與 `web-0` 至 `web-2`。
3. 開啟 Pods 並檢視 `team-a` 的 `web-0`、`web-1`、`web-2`，執行 metrics 404／503 測試 → 三列依序顯示 CrashLoopBackOff、ImagePullBackOff、Terminating，Pod 詳細資料的事件限於該 Pod。Metrics 無法取得時，用量為 `—` 並有說明，Pod 清單仍可用。
4. 在 All namespaces 對 `web` 執行 Scale，先取消再確認。將 `team-a` 的 `frontend` 調為 3，查看 `team-b` 同名列，再開啟建立對話框 → HPA 警告出現在輸入副本數前，取消時無 PATCH。確認後只更新目標列，`team-a` 顯示 2/3，`team-b` 維持 2/2。建立時未選 namespace，Continue 停用。
5. 執行說明中的前端指令及相依檔比對，檢視 Chromium 事件情境與截圖 → 各指令 exit 0。600 筆事件依時間顯示最新 500 筆並標明總數，Warning 篩選得到 125 筆，新事件在 30 秒內出現且仍停在原列。YAML、Restart、Logs、Terminal 與 alice 的權限檢查通過。1440px 和 390px 的 Dark／Light 畫面對比達標，寬表格在容器內捲動。

Owner 逐條記錄實際指令或操作、觀察與判定。例如「第 4 條通過，只有 `team-a/frontend` 從 2/2 變為 2/3」。
