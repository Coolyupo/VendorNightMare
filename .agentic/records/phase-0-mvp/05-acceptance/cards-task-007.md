# task-007 驗收卡 v2

第二輪，對應核可計畫 v2。審查版本為 HEAD `dacfe221ecce3f9996a581902f7500ffe5462f0c` 加上工作區差異（Reviewer neon 於 run 0073 核予 APPROVED，0 Major）。本檔取代 v1。

**第 1 條可離線執行，第 2–5 條必須在隔離、可拋棄的 Kubernetes 1.37 叢集執行。** 目前實機狀態：第 2 條已由使用者在 kind 通過；第 3 條曾有一項 FAIL，修正後尚未重跑；第 4–5 條從未執行。實機項目無法執行就判定不通過或回報阻塞，不可由離線結果推定通過。

## 實機前置（二選一）

**A. 沿用現有叢集（建議）**：上次 `install` 通過的叢集還在時使用。第一輪退回後只改了測試腳本與說明，chart 與映像未變，不需重建或重裝，直接從第 3 條開始。請使用與當時相同的使用者與 `TMPDIR`。

**B. 重建**：叢集已刪除，或 `run.sh` 表示找不到叢集或安裝紀錄時使用，並從第 2 條開始。環境需求見 [操作文件](../../../../tests/e2e/README.md)。

```bash
cd /mnt/g/VendorNightmare
bash tests/e2e/run.sh cluster-down   # 會刪除上次的測試叢集；沒有紀錄時 exit 2，可忽略
bash tests/e2e/run.sh cluster-up
bash tests/e2e/run.sh images         # 預期 exit 0；失敗時保留完整輸出
```

不可使用本機既有的 `kubernetes-admin@kubernetes` context。

## 驗收項目

1. **離線層（AC1、AC2 的離線部分）** → 三個指令皆 exit 0。`offline` 的六部分都是 `exit 0` 且沒有 `FAIL`；其中可看到 `PASS platform-system/platform-suite-preflight: may get configmaps/extension-apiserver-authentication in kube-system`（安裝前需要），以及 `PASS live audit: 159 questions ... leftover hook RBAC, a widened and an unreachable cluster fail`（安裝後殘留會被抓到）。

   ```bash
   bash tests/e2e/run.sh offline &&
   python3 -B crates/platform-apiserver/scripts/check-chart.py &&
   python3 -B crates/platform-controller/scripts/check-chart.py
   ```

2. **單一安裝（AC1，實機）** → 結尾為 `== install: 12 passed, 0 failed` 與 `== install: exit 0`：一次 `helm install` 成功且 preflight 物件已清除，三個 Deployment 與三個 APIService 皆 Available，初始管理員可登入並換掉初始密碼。

   ```bash
   bash tests/e2e/run.sh install
   ```

   走前置 A 時不要重跑：這個指令只接受全新叢集，會拒絕並失敗。請引用使用者先前的實機通過紀錄；第 3–5 條也會先核對叢集與安裝紀錄是否相符。

3. **最小權限（AC2，實機，本輪修正重點）** → 沒有 `FAIL`，結尾為 `== rbac live: 0 failed` 與 `== rbac: exit 0`。必須看到 `PASS platform-system/platform-suite-preflight: may not get configmaps/extension-apiserver-authentication in kube-system`（上次失敗的那一列，預期已改為 `may not`）；Gateway 與 APIServer 對 `secrets/akuma-ca` 皆為 `may not get`。

   ```bash
   bash tests/e2e/run.sh rbac
   ```

4. **租戶隔離、Gateway 與跨角色瀏覽器（AC3，實機）** → 三個指令皆 exit 0，依序為 42、20、11 passed，0 failed。可看到 alice 只見 team-a；VAP 與 PSA 拒絕越權變更和特權 Pod；兩隊以 Pod IP 互連五次皆不通，各自的正對照可連；登出與停用使用者後，watch 與 exec 以 1008 關閉，且 alice 的連線不受影響；alice 直接開管理頁得到 `Access denied`。

   ```bash
   bash tests/e2e/run.sh tenants
   bash tests/e2e/run.sh gateway
   bash tests/e2e/run.sh browser
   ```

5. **Catalog 生命週期（AC3，實機）** → 結尾為 `== catalog: 6 passed, 0 failed` 與 `== catalog: exit 0`：同步兩版 chart，alice 在 Console 安裝、升級（移除舊物件）與刪除（物件清空）；cluster-scoped 與跨 namespace 的 chart 皆為 `Forbidden`，且沒有留下任何物件。

   ```bash
   bash tests/e2e/run.sh catalog
   ```

**第 3–5 條的指令可以重複執行，彼此獨立。其中一項失敗時請繼續跑完其餘項目，再一次回報所有 `FAIL` 行**，避免每次只修一項。只有 `install` 失敗才需要重建叢集。

## 收尾

全部通過後才執行；有失敗時請保留叢集，以便修正後續跑。

```bash
bash tests/e2e/run.sh cluster-down   # 只刪除 cluster-up 建立的叢集
```

暫存目錄 `${TMPDIR:-/tmp}/akuma-e2e-<uid>` 含測試密碼，叢集刪除後請一併移除。
