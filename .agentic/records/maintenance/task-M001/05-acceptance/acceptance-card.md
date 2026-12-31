# 驗收卡：task-M001 — 依參考圖重新設計 Akuma Console

卡片版本 v1。完整說明與已知限制見 [walkthrough.md](walkthrough.md)。

```text
── 驗收卡 task-M001 ──────────────────────────
版本：base 19364de + task-M001 工作區差異（33 檔，review 第 1 輪 APPROVED）/ 卡片 v1
前置：在 web/ 執行 npm run dev:mock，以約 1280px 寬的視窗開啟 http://localhost:5173。
      帳號與密碼相同：admin、alice、dev。Project 選 team-a。每條從重新整理後的頁面開始。
請逐條確認：
1. 【外框／Overview】以 admin 登入，在 kube-system 表按 Next，再於該表搜尋「kube-」；
   按頂列 Light 後重新整理；最後把視窗縮到 390px，逐一開五頁
   → 四張摘要卡中 Nodes Ready 為 2 / 2；頁碼文字由「Showing 7–7 of 7 services」變為
     「Showing 1–4 of 4 services」，platform-system 表仍是 3 列；重新整理後維持亮色；
     390px 下五頁都沒有整頁水平捲動
2. 【Workloads】開 Deployments，按 Next，再搜尋「EXAMPLE/FRONTEND」；清除搜尋後把 Scope 改為
   Project: team-a；另以 alice 登入看同一頁
   → 依序顯示「7–8 of 8」「1–3 of 3」「1–2 of 2」deployments，tabs 名稱沒有數字；
     admin 的列有 YAML、Delete、Scale、Restart rollout，alice 只有 YAML 且沒有 Create Deployment
3. 【Traffic】以 admin 開 Traffic，Source type 選 Ingress rule、Source rule 選 web-ingress，
   按 Simulate；再於服務流向搜尋「web-2」
   → 由上而下是路徑模擬、服務流向、完整拓撲；結果為 Blocked 並列出 allow-web-ingress，
     拓撲中的 web 同步標示；服務流向剩「Showing 1–1 of 1 service flows」
4. 【Explorer】以 admin 在 Workloads 分類按 Next，再搜尋「storageclass」並點開；
   另以 dev 搜尋同一字串，並直接開 /explorer/storage.k8s.io/storageclasses
   → admin 先看到「Showing 7–7 of 7 kinds」，之後能進入 StorageClass 頁；
     dev 搜尋不到任何結果，直接開網址顯示 Access denied
5. 【Catalog】以 admin 把 Per page 改為 16，安裝 Plain Chart，名稱填 accept-demo；
   切到 team-b 再切回 team-a，然後刪除 accept-demo；另以 dev 開 Catalog
   → 圖卡顯示「Showing 1–9 of 9 charts」；安裝後計數由 1 installed 變為 2 installed，
     team-b 看不到 accept-demo，刪除後回到 1 installed；dev 看不到來源摘要、Sources 與 Add source
回覆範例：「task-M001 ok」／「task-M001 第 2 條不對：搜尋後仍停在第 2 頁」
──────────────────────────────────────────
```
