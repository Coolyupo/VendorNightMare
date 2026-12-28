# task-006 Platform Controller 與 Admission Policies 交接

2026-12-28 · Implementer neon · HANDOFF run 0050 · 驗收卡 v3

Reviewer `astra` 已於 run `0049` 完成 Round 3 獨立複審並給出 **APPROVED**（0 Major、0 Minor），詳見 [astra-review-task-006-round-3.md](../02-peer-review/astra-review-task-006-round-3.md)。所有變更嚴格限於核可 Target Files，既有 `catalog.rs` 零修改，HANDOFF 階段未改動任何產品檔案。

## 實作架構總覽

- **入口、探針與 Leader Election**（`crates/platform-controller/src/{main.rs,leader.rs}`）：
  - 8081 埠提供 `/healthz` 與 `/readyz`（待命副本亦回報 `200`，避免滾動更新卡住）。
  - 以 `platform-system/platform-controller` `Lease` 進行選舉（15s 期限、2s 續約、10s `renew_deadline`），更新一律帶 `resourceVersion`；對手過期以本機觀察紀錄未變更時間判斷；`acquire` 與 `renew` 皆以 RPC 送出前之本機單調時間作為 `last_renewed`，並以 `tokio::select!` 將進行中的續約 RPC 約束於 `last_renewed + renew_deadline`，避免回應延遲或 RPC 卡住導致雙 leader。正常關閉時於所有 reconciler（含 `catalog::run`）排空期間持續續約，排空後再釋放 Lease；失聯則立即取消協調並以非 0 退出。
- **Leader 啟動工作**（`crates/platform-controller/src/bootstrap.rs`）：三個任務併行重試互不阻擋——設定 `platform-system` `pod-security.kubernetes.io/enforce: restricted`；透過 `platform-common::tls` 協調 `akuma-ca`、`platform-apiserver-tls` 與三個 `*.api.akuma.io` `APIService` `caBundle`（缺席略過、每小時重跑）；於零 `User` CR 時依 `Secret → Group → User` 建立初始 `admin`/`admin`（保留既有 `user-admin` Secret，日誌不印密碼）。
- **受管 Namespace 與 Tenant 協調**（`crates/platform-controller/src/reconcilers/{namespace.rs,tenant.rs}`）：
  - 排除系統 namespace（`platform-system`、`akuma-credentials`、`default`、`kube-*`）與終止中 namespace。
  - 改掛不同 Tenant 時先撤銷舊租戶成員綁定，再寫入 `tenancy.akuma.io/managed-by-tenant` 註解，並嚴格依 `PSA → NetworkPolicy → Quota/LimitRange → deployer SA/RB → 成員 RB` 順序協調；不可變 `roleRef` 衝突時先刪再建；無效 Quota／LimitRange 或無效成員不阻擋其他授權並反映於 `Tenant.status.conditions`；標籤移除且仍有 `CatalogRelease` 時保留 `akuma-catalog-deployer`。
  - `Tenant` reconciler 同時監看 Namespace 標籤與 `managed-by-tenant` 註解，更新排序後的 `managedNamespaces` 與 `Ready` condition，且狀態寫入不自我觸發。
- **IAM 與 Session 清理**（`crates/platform-controller/src/reconcilers/identity.rs`）：`User` 透過 `iam.akuma.io/cleanup` finalizer 確保停機刪除亦能清理 Session 與固定名稱 `akuma-credentials/user-<name>`（不依 `credentialSecretRef` 刪除）；停用時保留 Secret 與 `lastLoginTime` 並只清該使用者 Session；`Group` 維持去重 `memberCount`；`Session` 於到期、停用或使用者確認 404 時刪除，非 404 API 錯誤一律重試不誤刪。
- **Helm 模板與 VAP**（`deploy/helm/platform-suite/templates/controller/{deployment,rbac,admission-policy}.yaml`、`crates/platform-controller/scripts/check-chart.py`）：`restricted` Pod 安全設定、`/tmp` `emptyDir`、最小權限 RBAC（`bind` 限 `admin`/`edit`/`view`、`akuma-credentials` 僅 `create`/`delete`、無 `escalate`／萬用字元／`cluster-admin`），以及 `ValidatingAdmissionPolicy`（`failurePolicy: Fail`、`Deny`、以 `authorizer.group('tenancy.akuma.io').resource('tenants').check('update')` 判定平台管理員並涵蓋 `CREATE`/`UPDATE` 及 `/status`、`/finalize`）。

## 審查修正歷程

- **Round 1 → Round 2**（[neon-report-task-006-round-2.md](../04-testing/neon-report-task-006-round-2.md)）：續約 RPC 加入 `renew_deadline` 絕對逾時約束與 `release` 3 秒逾時；Namespace 改掛先撤銷舊租戶成員綁定再更新註解與策略。
- **Round 2 → Round 3**（[neon-report-task-006-round-3.md](../04-testing/neon-report-task-006-round-3.md)）：`acquire` 與 `renew` 均以 RPC 送出前時間作為 `last_renewed`，補上「先寫入、延遲回應成功、下一次續約卡住」之零重疊雙副本回歸測試。

## Owner 驗收步驟與未覆蓋範圍

請依 [驗收卡 v3](cards-task-006.md) 逐條執行 5 組指令並記錄實際輸出、退出碼與判定。因環境無可用 Kubernetes 1.37+ 叢集，AC3（Pod Security 實機拒絕 `privileged`／`hostPath: /` Pod 與 VAP 實機求值）依 run `0043` 核可決議留待 `task-007` 實機整合補驗。
