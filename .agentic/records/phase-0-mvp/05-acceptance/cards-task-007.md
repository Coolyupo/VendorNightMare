# task-007 驗收卡 v1

審查版本為 HEAD `2a5913940f8f528984ceb133b8731956e175094c` 加上工作區差異（Reviewer neon 於 run 0056 核予 APPROVED，0 Major、2 Minor）。

**第 1 條可離線執行；第 2–5 條必須在隔離、可拋棄的 Kubernetes 1.37 叢集執行，至今尚未執行過。** 依 run 0054 的裁示，實機項目不可再延後；無法執行就判定不通過，或回報阻塞，不可由離線或模擬結果推定通過。

## 實機前置

需要 `docker`（可存取 socket）、`kind`、Helm 4、`kubectl`、Node 22+、`openssl`、Python 3 與 PyYAML、`web/node_modules` 與 Playwright Chromium。不用 kind 時，改依 [操作文件](../../../../tests/e2e/README.md) 預載映像並設定三個 `AKUMA_E2E_*` 變數。不可使用本機既有的 `kubernetes-admin@kubernetes` context。

```bash
cd /mnt/g/VendorNightmare
docker info >/dev/null && kind version      # 任一失敗：第 2–5 條無法執行
bash tests/e2e/run.sh cluster-up
bash tests/e2e/run.sh images                # 外部映像 tag 尚未確認存在，會在這裡或 cluster-up 失敗
```

## 驗收項目

1. **離線層與 preflight 正負案例（AC1、AC2 的離線部分）** → 三個指令皆 exit 0。`offline` 的六部分都是 `exit 0` 且沒有 `FAIL`；其中 preflight 設定正確時 exit 0，缺 key 或 ConfigMap 不存在時 exit 2，讀取被拒或 API 連不上時 exit 1，失敗時都有診斷訊息。

   ```bash
   bash tests/e2e/run.sh offline &&
   python3 -B crates/platform-apiserver/scripts/check-chart.py &&
   python3 -B crates/platform-controller/scripts/check-chart.py
   ```

2. **單一安裝（AC1，實機）** → 最後兩行為 `== install: 12 passed, 0 failed` 與 `== install: exit 0`：一次 `helm install` 成功且 preflight 物件已清除，三個 Deployment 與三個 APIService 皆 Available，聚合 API 有回應，初始管理員可登入並換掉初始密碼。

   ```bash
   bash tests/e2e/run.sh install
   ```

3. **最小權限（AC2，實機）** → 沒有 `FAIL`，結尾為 `== rbac live: 0 failed` 與 `== rbac: exit 0`。輸出中 Gateway 與 APIServer 對 `secrets/akuma-ca` 皆為 `may not get`；Gateway 只能 impersonate `users`、`groups`，對 serviceaccounts、uids、userextras 皆為 `may not`。

   ```bash
   bash tests/e2e/run.sh rbac
   ```

4. **租戶隔離、Gateway 與跨角色瀏覽器（AC3，實機）** → 三個指令皆 exit 0，依序為 42、20、11 passed，0 failed。可看到 alice 只見 team-a、VAP 與 PSA 拒絕越權變更和特權 Pod；team-b 連 team-a 的 Pod IP 五次皆不通，而兩隊各自的正對照可連；登出與停用使用者後，watch 與 exec 以 1008 關閉且 alice 的連線不受影響；alice 直接開管理頁得到 `Access denied`。

   ```bash
   bash tests/e2e/run.sh tenants &&
   bash tests/e2e/run.sh gateway &&
   bash tests/e2e/run.sh browser
   ```

5. **Catalog 生命週期（AC3，實機）** → 結尾為 `== catalog: 6 passed, 0 failed` 與 `== catalog: exit 0`：同步兩版 chart，alice 在 Console 安裝、升級（移除舊物件）與刪除（物件清空）；cluster-scoped 與跨 namespace 的 chart 皆為 `Forbidden`，且沒有留下任何物件。

   ```bash
   bash tests/e2e/run.sh catalog
   ```

## 收尾

```bash
bash tests/e2e/run.sh cluster-down   # 只刪除 cluster-up 建立的叢集
```

暫存目錄 `${TMPDIR:-/tmp}/akuma-e2e-<uid>` 含測試密碼，叢集刪除後請一併移除。若 `install` 失敗，需先 `cluster-down` 再以新叢集重跑；請保留 `FAIL` 行與 preflight Job log 作為證據。
