# task-004 驗收卡 v3

核可 plan v1。驗收版本為 HEAD `48da8026` 加上 neon 於 run 0029 審查的第三輪工作區差異。請在同一個 Bash 工作階段從下列目錄開始。瀏覽器檢查需要已安裝 Playwright Chromium 且可綁定本機 loopback。

```bash
cd /mnt/g/VendorNightmare/web
```

1. 執行 lint、型別檢查、正式建置、測試及產物掃描 → 指令均成功，Vitest 顯示 6 個測試檔、14 項通過。產物含本機 Monaco worker，掃描無 mock 或指定 CDN 字串。

   ```bash
   npm run lint &&
   npm run typecheck &&
   npm run build &&
   npm test &&
   test -n "$(find dist/assets -name 'editor.worker-*.js' -print -quit)" &&
   ! grep -rliE 'mockServiceWorker|Mock terminal|mswjs|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com' dist
   ```

以下指令只需執行一次，依第 2–5 條核對同一份輸出。整體退出碼應為 0。

```bash
npm run check:browser
```

2. 檢查登入、偏好與登出流程 → admin 登入後切換深色主題，重新載入仍保留。登出後重新載入仍可從登入頁登入。腳本印出 `PASS session and persisted preferences`，並在後續切換 alice 時檢查登出。
3. 檢查 Explorer 的 Widget 操作 → Discovery 提供 `widgets.demo.io`，Monaco 建立回 201，更新後回應含 `spec.enabled: true`，刪除後清單移除該列。腳本印出 `PASS discovered Widget CRUD`。
4. 檢查 Workloads → Deployment 擴容後表格顯示 3 個副本，Pod 日誌出現 `Request completed`，Terminal 執行 `echo sample` 後出現獨立的 `sample` 輸出行。腳本印出 `PASS scale, logs, terminal`。
5. 檢查 alice 隔離 → project 僅有 `team-a`，側欄沒有 Users，直接開啟 `/admin/users` 顯示 `Access denied`。腳本印出 `PASS alice isolation`。
