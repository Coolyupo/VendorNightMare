# task-006 驗收卡 v3

審查版本為 HEAD `aa4637a4bf85b2851a2e7d57142250a1077d69d9` 加上 Round 3 工作區差異（Reviewer `astra` 已於 run `0049` 核予 `APPROVED`，0 Major、0 Minor）。請於專案根目錄 `/mnt/g/VendorNightmare` 使用同一 Bash 工作階段執行下列 5 條驗收項目；需要已快取相依的 Rust 工具鏈、Helm、Python 3 與 PyYAML。

> 依 Owner 於 run `0043` 核可之計畫 `v1`，本環境無可用 Kubernetes 1.37+ 叢集與離線 CEL admission 求值器，AC3（Pod Security 實機拒絕 `privileged`／`hostPath: /` Pod 與 VAP CEL 實機求值）留待 `task-007` 依實機矩陣補驗。

```bash
cd /mnt/g/VendorNightmare
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR=/tmp/akuma-target
```

1. **AC1 & P1／P5 啟動引導與憑證迴圈驗證** → 執行 `testing::bootstrap_` 測試，退出碼為 `0` 且 4 項測試全數通過：空叢集依 `Secret → Group → User` 順序建立 `akuma-credentials/user-admin`（可通過 `verify_password("admin", ...)`）、`Group/admins`（含 `admin`）、`User/admin` 與 `platform-system` 之 `pod-security.kubernetes.io/enforce: restricted` 標籤；已有任一 `User` 時零寫入；中途失敗後重試可完成且不覆寫既有密碼 Secret；`akuma-ca`、`platform-apiserver-tls` 與三個 `*.api.akuma.io` `APIService` 之 `caBundle` 均正確注入且缺席時略過。

   ```bash
   cargo test --locked --offline -p platform-controller testing::bootstrap_
   ```

2. **AC2 & P2／P3 受管 Namespace 協調與完整回收驗證** → 執行 `testing::namespace_` 測試，退出碼為 `0` 且 4 項測試全數通過：受管 namespace 具備三組 RoleBinding（群組帶 `akuma:` 前綴）、PSA 標籤、`akuma-catalog-deployer` SA 與 `edit` 綁定、`ResourceQuota`、`LimitRange`、`NetworkPolicy` 且重跑冪等；`Tenant.status.managedNamespaces` 已排序並排除系統 namespace；PSA／NetworkPolicy 失敗時不授予新權限；不可變 `roleRef` 衝突時先刪再建；無效 Quota 不阻擋授權並於 Tenant status 回報；成員移除／清空、關閉 `networkIsolation`、改掛 Tenant（即使策略寫入失敗亦先撤銷舊租戶成員綁定並同步新舊 Tenant）、刪除 Tenant（撤成員綁定保留隔離與 deployer）、移除標籤（仍有 `CatalogRelease` 時保留 deployer，全清後移除 deployer 與註解並保留 PSA）及終止中 namespace 略過皆符合預期。

   ```bash
   cargo test --locked --offline -p platform-controller testing::namespace_
   ```

3. **AC4 & P4／P5 User／Group／Session 清理與 Leader Election 驗證** → 執行 `testing::identity_` 與 `testing::leader_` 測試，退出碼為 `0` 且共 6 項測試全數通過（`identity_` 3 項、`leader_` 3 項）：停用與重啟 `User` 保留密碼 Secret 與 `lastLoginTime` 且只刪該使用者 Session；刪除 `User` 僅清該帳號 Session 與固定名稱 `akuma-credentials/user-<name>`（不碰外部 `credentialSecretRef`）且失敗時保留 `iam.akuma.io/cleanup` finalizer；`Group` 計算去重後 `memberCount`；`Session` 過期／停用／404 刪除而 500 API 錯誤絕不誤刪；雙副本同時只有單一 leader、正常釋放即接管、續約 RPC 卡住於 10 秒 `renew_deadline` 步退、先寫入延遲 7 秒回應成功且下次卡住時仍以送出時間起算於第 12 秒步退且備援尚未接手（零雙 leader 重疊）。

   ```bash
   cargo test --locked --offline -p platform-controller testing::identity_ &&
   cargo test --locked --offline -p platform-controller testing::leader_
   ```

4. **P6 Helm Chart、最小權限 RBAC 與 VAP 靜態檢核** → 執行 `helm lint` 與兩支 `check-chart.py`，退出碼為 `0` 且印出兩段 `verified` 訊息：Controller Deployment 具備 non-root（65532）、`RuntimeDefault`、`readOnlyRootFilesystem`、drop `ALL`、`/tmp` `emptyDir`、`POD_NAME`、`terminationGracePeriodSeconds: 30` 與 8081 `/healthz`／`/readyz`；無 `escalate`／萬用字元／`cluster-admin`，`bind` 僅限 `admin`/`edit`/`view`，`akuma-credentials` 僅 `create`/`delete` 無讀取權；VAP `akuma-managed-namespace-labels` 為 `failurePolicy: Fail`、涵蓋 `CREATE`/`UPDATE` 與 `namespaces`／`/status`／`/finalize`、VAP Binding 為 `Deny`；`controller.enabled=false` 時不渲染任何 controller 或 VAP 資源。

   ```bash
   helm lint deploy/helm/platform-suite -n platform-system &&
   python3 crates/platform-controller/scripts/check-chart.py &&
   python3 crates/platform-apiserver/scripts/check-chart.py
   ```

5. **P6 全工作區格式、Clippy 與回歸測試** → 全部退出碼為 `0`：格式通過、Clippy 0 warning、全工作區 69 項測試通過（`platform-api-types` 8、`platform-apiserver` 6、`platform-common` 15、`platform-controller` 27、`platform-gateway` 13）、`git diff HEAD --check` 無異常。

   ```bash
   cargo fmt --check &&
   cargo clippy --workspace --all-targets --locked --offline -- -D warnings &&
   cargo test --workspace --locked --offline &&
   git diff HEAD --check
   ```
