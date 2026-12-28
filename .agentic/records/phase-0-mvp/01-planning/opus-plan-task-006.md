# Implementation Plan: opus - task-006 / Platform Controller & Admission Policies

- **Drafted by**: opus（Planner，run `0042`）
- **Date / Version**: 2026-12-28 / v1
- **Phase / Task**: `phase-0-mvp` / `task-006`
- **Spec**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`，Phase Goals、§1、§2)
- **Task**: [task-006-platform-controller.md](../../../phases/phase-0-mvp/tasks/task-006-platform-controller.md)
- **Git Baseline**: `50e558f`（工作區只有 `.acps-loop/config.json` 與產生的 `sign-off.md` 變更，與本 task 無關）
- **取代**: [antigravity-task-006-plan.md](antigravity-task-006-plan.md) (`v3`，保留作歷史)
- **角色**: Implementer `neon` · Reviewer `astra` · Owner `neon`

---

## 🎯 Goal Summary

`task-005` 已建立 controller 的入口與 Catalog reconciler。本 task 補上其餘部分，讓平台可以單獨安裝並運作：

1. Leader election，所有 reconciler（含 Catalog）只在 leader 上執行。
2. 啟動工作：`platform-system` 的 PSA 標籤、CA 與憑證簽發續簽、`admin`/`admin` 引導。
3. Tenant 與 Namespace 協調、User/Group 狀態、Session 清理。
4. Controller 的 Helm 模板與 `ValidatingAdmissionPolicy`（VAP）。

不做：CA 輪替、OIDC、修改 Catalog 行為、`task-007` 的 preflight 與 E2E。

## 🔎 對照已完成程式碼後的決定

Owner 核可本 plan 即核可這些決定。

1. **以 Namespace 為主要協調對象，而不是只協調 Tenant。** Namespace 換到別的 Tenant 或移除標籤時，舊的 RoleBinding 必須收回，否則原租戶仍保有權限。只看 Tenant 會漏掉這些情況。
2. **User 使用 finalizer（`iam.akuma.io/cleanup`）。** 這樣 controller 停機期間刪除的使用者，恢復後仍會清掉 Session 與憑證。憑證只依名稱刪除 `user-<name>`；不依 `credentialSecretRef` 刪除，因為它可能指向 Catalog 的 repo 憑證。Controller 因此不需要列出或讀取 `akuma-credentials` 的 Secret。
3. **停用使用者時保留密碼 Secret**，只刪 Session；刪除使用者時兩者都刪。
4. **系統 namespace 一律不受 Tenant 管理。** `platform-system`、`akuma-credentials`、`default`、`kube-*` 即使被加上標籤也不協調，否則租戶可能取得密碼雜湊的讀取權。
5. **VAP 以「能否更新 `tenants.tenancy.akuma.io`」判斷平台管理員。** kubeadm 1.29 之後的管理員屬於 `kubeadm:cluster-admins`，不是 `system:masters`；寫死群組名稱會擋住合法管理員。
6. **CREATE 也要受 VAP 管制。** 否則任何能建立 namespace 的人都可自行掛上某租戶的標籤，並因此通過該租戶的 NetworkPolicy。
7. **RoleBinding 使用 `bind` 權限**，且限定 `admin`、`edit`、`view` 三個 ClusterRole，不給 controller `escalate` 或 cluster-admin。

## ✅ 可觀察的驗收條件

離線層（正式 `kube-rs` client 接到記憶體內的假 API server）：

- **P1（AC1）**：沒有任何 `User` 時建立 `user-admin` Secret、`Group/admins`、`User/admin`，且 `admin` 可通過 `verify_password`；已有任一 `User` 時不建立任何東西；中途失敗後重跑可完成；既有 Secret 不被覆寫。`platform-system` 具 `restricted` 標籤。
- **P2（AC2）**：受管 namespace 具備三種 RoleBinding（群組帶 `akuma:`）、PSA 標籤、deployer SA 與 `edit` 綁定、ResourceQuota、LimitRange、NetworkPolicy；重跑結果不變；`managedNamespaces` 正確且已排序。
- **P3（AC2）**：從 Tenant 移除成員、清空角色、關閉 `networkIsolation`、namespace 改掛 Tenant、移除標籤、刪除 Tenant 時，多餘的權限與物件會被收回。
- **P4（AC4）**：停用使用者後其 Session 全部刪除、他人的保留；刪除使用者時 Session 與 `user-<name>` 都刪除後才放行 finalizer；API 發生錯誤時不得誤刪 Session。
- **P5（D7）**：兩個實例只有一個成為 leader；無法續約時停止工作並結束程序。憑證 Secret 與三個 `caBundle` 都由 leader 建立。
- **P6**：`helm lint`、`helm template` 通過；檢查腳本確認 RBAC 與 VAP 內容；fmt、clippy、全 workspace 測試通過。

實機層（AC3 全部、VAP 的實際判斷、PSA 拒絕 Pod）：規劃時叢集仍為 `network is unreachable`，本機也沒有 CEL 求值工具，**無法離線執行 VAP 運算式**。依 `task-002`、`task-003`、`task-005` 的裁示，提議記為「未執行」並由 `task-007` 補驗，測試矩陣見下方。**AC3 是本 task 唯一完全無法離線證明的條件，請 Owner 在 PLAN_REVIEW 明確裁示。**

## 🛠️ Architecture & Target Files

- `[MODIFY] crates/platform-controller/`
- `[MODIFY] deploy/helm/platform-suite/templates/controller/`（`_placeholder.tpl` 改為實際模板）
- `[MODIFY] Cargo.lock`（只允許 `platform-controller` 依賴清單變動，不升級版本）

不改 `platform-common`、`platform-api-types`、`values.yaml`、`docker/**`、`templates/catalog/**`。`catalog.rs` 只允許調整可見性以共用工具函式，不改行為。

| 檔案（`crates/platform-controller/` 下） | 職責 |
| :--- | :--- |
| `src/main.rs` | 啟動 health server、取得 leader、併行啟動全部工作 |
| `src/leader.rs` | Lease 取得、續約、釋放 |
| `src/bootstrap.rs` | PSA 標籤、憑證迴圈、初始管理員 |
| `src/reconcilers/namespace.rs` | 受管 namespace 內的所有物件與回收 |
| `src/reconcilers/tenant.rs` | `Tenant.status` |
| `src/reconcilers/identity.rs` | User、Group、Session |
| `src/testing.rs`（`#[cfg(test)]`） | 假 API server，可參考 `catalog.rs` 測試內的 `Cluster` |
| `scripts/check-chart.py` | 渲染 chart 並檢查 RBAC 與 VAP |

## 🔗 Interface & Behaviour

**Leader election**

- `platform-system` 的 Lease `platform-controller`，期限 15 秒、每 2 秒續約、10 秒內無法續約就視為失去 leader。更新一律帶 `resourceVersion`。
- 對方的 Lease 是否過期，以本機觀察到「內容沒有變化」的時間計算，不直接比對對方時鐘。
- 失去 leader 時以非 0 結束程序，由 Deployment 重啟。正常關閉時，Catalog 排空期間繼續續約，之後才釋放 Lease。
- 時間型別使用 `k8s_openapi::jiff`，不新增套件。
- `/healthz` 與 `/readyz` 在 8081。待命的副本也回報 ready，否則滾動更新會卡住。

**啟動工作（leader 上，各自重試，互不阻擋）**

- 在 `platform-system` 設定 `pod-security.kubernetes.io/enforce: restricted`。
- 憑證迴圈：依序呼叫 `ensure_default_ca`、`ensure_serving_cert_secret`、`inject_apiservice_ca_bundle`。名稱與 SAN 必須與 `platform-apiserver` 的 `bootstrap-certs` 完全一致（Secret `platform-apiserver-tls`）。成功後每小時重跑一次，可補回 Helm 升級遺失的 `caBundle`。`APIService` 不存在時記錄並略過。
- 初始管理員：直接向 API 查詢 `User`，數量為 0 才執行。順序為 Secret → Group → User；**User 最後建立**，因為它是「已完成」的判斷依據。只在啟動時檢查一次。日誌提醒使用預設密碼，但不印出密碼。

**Namespace 協調**

- 觸發來源：Namespace、Tenant（對應到帶該標籤的 namespace）、由本 controller 建立的 RoleBinding；另外每 5 分鐘重新檢查。
- 開始建立物件前，先在 namespace 寫入註解 `tenancy.akuma.io/managed-by-tenant=<t>`，作為日後回收的依據。沒有標籤也沒有註解的 namespace 直接略過。
- 所有物件帶 `app.kubernetes.io/managed-by: akuma-platform-controller`，以 server-side apply（force）寫入。

| 物件 | 名稱 | 內容 |
| :--- | :--- | :--- |
| RoleBinding | `akuma-tenant-{admins,members,viewers}` | 分別綁定 ClusterRole `admin`、`edit`、`view`；沒有成員時刪除 |
| ServiceAccount 與 RoleBinding | `akuma-catalog-deployer` | 綁定 `edit` |
| NetworkPolicy | `akuma-tenant-isolation` | 只限制 Ingress，允許同一 Tenant 的 namespace；`networkIsolation: false` 時刪除 |
| ResourceQuota / LimitRange | `akuma-tenant-default` | 來自 `defaultQuota`、`defaultLimitRange`；未設定時刪除 |

- 順序為 PSA → NetworkPolicy → Quota/LimitRange → SA → RoleBinding。PSA 或 NetworkPolicy 失敗時不授予新權限。Quota 內容無效時只回報錯誤，不影響其他項目。
- `roleRef` 不可變更；若同名綁定指向其他角色，先刪除再建立。
- 成員名稱以 `platform-common::identity` 驗證，無效者略過並寫入 condition。
- 回收規則：

| 情況 | 處理 |
| :--- | :--- |
| 改掛到另一個 Tenant | 以新 Tenant 內容覆寫，並刪除新 Tenant 不需要的物件 |
| Tenant 已刪除 | 只刪除三個成員 RoleBinding，保留隔離與 deployer |
| 標籤已移除 | 刪除全部受管物件與註解；PSA 標籤保留。仍有 `CatalogRelease` 時先保留 deployer，因為 Catalog 清理需要它 |
| 正在終止 | 不處理 |

**狀態與身分**

- Tenant：更新 `managedNamespaces` 與 `Ready` condition。namespace 改掛時，新舊 Tenant 都要更新（標籤與註解各對應一個）。
- User：`status.phase` 跟隨 `spec.disabled`。Gateway 也以 phase 判斷停用，所以重新啟用時必須更新。不可覆寫 `lastLoginTime`。
- Group：`memberCount` 為去除重複後的人數。
- Session：使用者停用、確認不存在（404）或已過期時刪除；其餘排程到 `expiresAt` 再檢查。其他 API 錯誤一律重試，不刪除。User 變更會觸發該使用者的所有 Session。
- 所有 status 寫入都不得再次觸發自身協調。

**Admission policy**（`akuma-managed-namespace-labels`，`failurePolicy: Fail`，binding 為 `Deny`）

比對 `namespaces`、`namespaces/status`、`namespaces/finalize` 的 CREATE 與 UPDATE。預定運算式：

```yaml
variables:
  - name: oldLabels
    expression: "oldObject == null ? {} : oldObject.metadata.?labels.orValue({})"
  - name: newLabels
    expression: "object.metadata.?labels.orValue({})"
  - name: managed
    expression: "'tenancy.akuma.io/tenant' in variables.oldLabels || 'tenancy.akuma.io/tenant' in variables.newLabels"
  - name: trusted
    expression: >-
      authorizer.group('tenancy.akuma.io').resource('tenants').check('update').allowed()
      || request.userInfo.username == 'system:serviceaccount:platform-system:platform-controller'
      || (request.operation == 'CREATE'
          && request.userInfo.username == 'system:serviceaccount:platform-system:platform-apiserver')
  - name: tenantUnchanged
    expression: "variables.oldLabels[?'tenancy.akuma.io/tenant'] == variables.newLabels[?'tenancy.akuma.io/tenant']"
  - name: podSecurityUnchanged
    expression: >-
      variables.newLabels.all(k, !k.startsWith('pod-security.kubernetes.io/')
        || (k in variables.oldLabels && variables.oldLabels[k] == variables.newLabels[k]))
      && variables.oldLabels.all(k, !k.startsWith('pod-security.kubernetes.io/') || k in variables.newLabels)
validations:
  - expression: "!variables.managed || variables.trusted || (variables.tenantUnchanged && variables.podSecurityUnchanged)"
```

`managed-by-tenant` 註解也用相同方式保護。

**Controller RBAC（最小權限）**

- 叢集範圍：
  - `tenants`、`users`、`groups`、`namespaces`：get/list/watch。
  - `users`、`groups`：另加 create/patch；`namespaces`：另加 patch；三種 CRD 的 `/status`：patch。
  - `rolebindings`：get/list/watch/create/patch/delete；`clusterroles`：`bind`，限 `admin`、`edit`、`view`。
  - `serviceaccounts`、`resourcequotas`、`limitranges`、`networkpolicies`：get/create/patch/delete。
  - `apiservices`：get/patch，限三個名稱。
- `platform-system`：`leases` get/create/update；`sessions` get/list/watch/delete；`secrets` create，另對 `akuma-ca`、`platform-apiserver-tls` 給 get/patch。
- `akuma-credentials`：`secrets` 只有 create 與 delete，**沒有 get、list、watch**。

Catalog 的權限已由 `templates/catalog/rbac.yaml` 提供，不重複宣告。

**Deployment**：SA 名稱 `platform-controller`（與 Catalog 約定一致）；符合 PSA `restricted`；`/tmp` 掛載 `emptyDir`（Catalog 渲染需要）；`POD_NAME` 由 downward API 提供；`terminationGracePeriodSeconds: 30`。全部模板受 `controller.enabled` 控制。

## 📝 Detailed Step-by-Step Execution Plan

1. [ ] 記錄基線並加入所需依賴（`axum` 由 dev-dependency 移到 dependency），以 `--offline` 更新 lockfile。
2. [ ] 建立測試用假 API server，支援 SSA、merge patch、`resourceVersion` 衝突、label selector 與錯誤注入。
3. [ ] 完成 `leader.rs` 與測試（以 tokio 暫停時間執行，不等待真實時間）。
4. [ ] 完成 `bootstrap.rs` 與測試。
5. [ ] 完成 `identity.rs` 與測試。
6. [ ] 完成 `namespace.rs`、`tenant.rs`，回收表的每一列都要有測試。
7. [ ] 整合 `main.rs`，讓 `catalog::run` 與新工作併行，並確認關閉順序。
8. [ ] 完成 Helm 模板與 `scripts/check-chart.py`。
9. [ ] 執行全部檢查，寫測試報告與 review request。

## 🧪 Verification & Rollback Plan

規劃時基線：全 workspace 55 項測試通過，`helm lint` 通過。

```bash
export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR="${TMPDIR:-/tmp}/akuma-target"
cargo fmt --check
cargo clippy --workspace --all-targets --locked --offline -- -D warnings
cargo test --workspace --locked --offline
helm lint deploy/helm/platform-suite -n platform-system
python3 crates/platform-controller/scripts/check-chart.py
python3 crates/platform-apiserver/scripts/check-chart.py
```

`check-chart.py` 需確認：controller 沒有 `escalate`、萬用字元或 cluster-admin；`bind` 限三個角色；`akuma-credentials` 沒有讀取權；VAP 的比對範圍、`Fail` 與 `Deny` 設定正確；`controller.enabled=false` 時不渲染 controller 資源。這只驗證內容，**不代表 VAP 的判斷已驗證**。

**留給 `task-007` 的實機矩陣（AC3）**：

| 身分 | 動作 | 預期 |
| :--- | :--- | :--- |
| 具 namespace update 權限的非管理員 | 移除或修改 `tenant`、PSA 標籤（含 `/status`） | 拒絕 |
| 同上 | 修改受管 namespace 的其他標籤 | 允許 |
| 具 namespace create 權限的非管理員 | 建立帶 `tenant` 標籤的 namespace | 拒絕 |
| kubeadm 管理員、`akuma:admins` | 上述全部 | 允許 |
| apiserver SA | 經 `POST projects` 建立 namespace | 允許 |
| 租戶成員 | 建立 `privileged` 或 `hostPath: /` 的 Pod | 拒絕 |

**Acceptance Card Draft**：

1. 執行 bootstrap 測試 → 空叢集得到 `admin` 與 `admins`；已有使用者時沒有任何寫入。
2. 執行 namespace 測試 → 受管物件齊全；移除成員、改掛、移除標籤、刪除 Tenant 後權限已收回。
3. 執行 identity 與 leader 測試 → 停用或刪除使用者後只清除該使用者的 Session；同時只有一個 leader。
4. 執行 `helm lint` 與兩支 `check-chart.py` → 全部通過。
5. 執行 fmt、clippy、workspace 測試 → 全部 exit 0。

**Rollback**：還原該次提交即可。若已安裝到叢集，移除 controller 前須先處理 User 的 finalizer，否則之後刪除 User 會卡住。

## ⚠️ Known Limitations

- 初始管理員使用公開的預設密碼（使用者裁示）。若刪光所有 `User` 再重啟 controller，會重新建立 `admin`/`admin`。
- 若在 controller 首次啟動前就先建立其他 `User`（例如 `seed-alice.yaml`），不會建立 `admin`。`task-007` 的安裝順序需注意。
- 預設 NetworkPolicy 會擋下來自 Ingress controller 等租戶外的流量，租戶需自行新增允許規則。租戶管理員可修改自己 namespace 的 NetworkPolicy（spec S9 已接受）。
- 設定含 `requests`/`limits` 的 Quota 時，沒有指定資源的 Pod 會被拒絕，除非同時設定 LimitRange。
- Controller 能修改 Group，實質上等同平台管理員，須保護其 ServiceAccount。

## ❓ Open Decisions for Owner

- 是否同意 AC3 的實機驗證延後到 `task-007`，並接受本 task 只對 VAP 做內容檢查。

未獲核可前不得修改產品程式碼。

<!-- planning complete -->
