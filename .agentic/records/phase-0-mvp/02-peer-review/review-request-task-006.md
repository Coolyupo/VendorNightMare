# task-006 獨立審查請求

2026-12-28 · run 0044 · Implementer neon · 指派 Reviewer astra

請以接手 HEAD `aa4637a4bf85b2851a2e7d57142250a1077d69d9` 核對工作區變更（含 `git status --short -uall` 列出的新增檔案；註：`.acps-loop/config.json` 為接手前既有未提交檔，不屬本 task 變更），並對照 [phase spec v3](../../../phases/phase-0-mvp/spec.md)、[任務檔](../../../phases/phase-0-mvp/tasks/task-006-platform-controller.md)、[plan v1](../01-planning/opus-plan-task-006.md) 與 [測試報告](../04-testing/neon-report-task-006.md)。

## 重點審查項目

1. **Leader Election 與生命週期（P5、D7）**：`leader.rs` 與 `main.rs` 的 Lease 取得／續約／釋放、`resourceVersion` 樂觀鎖、以本機觀察時間判斷對手過期、正常關閉排空期間持續續約與失聯時非 0 退出，以及待命副本維持 `/readyz` 為 200。
2. **啟動引導與憑證迴圈（AC1、P1、M2）**：`bootstrap.rs` 的 `platform-system` `restricted` 標籤、`Secret → Group → User` 順序、既有 Secret 保留與中途重試、不印預設密碼，及 CA / `platform-apiserver-tls` / 三個 `APIService` `caBundle`（缺席略過、每小時同步）。
3. **Namespace 與 Tenant 協調／回收（AC2、P2、P3、S1、S4、S9）**：`namespace.rs` 與 `tenant.rs` 的系統 namespace 保護、`PSA → NetworkPolicy → Quota/LimitRange → SA → RoleBinding` 順序、不可變 `roleRef` 刪除重建、無效 Quota 不阻擋授權、全部回收情境（改掛、刪 Tenant、移標籤含 `CatalogRelease` 保留 deployer、終止中略過）及 `managedNamespaces` 雙向更新。
4. **User / Group / Session 清理（AC4、P4、C3）**：`identity.rs` 的 `iam.akuma.io/cleanup` finalizer、停用清 Session 留 Secret 並保留 `lastLoginTime`、刪除僅依固定名稱刪 `user-<name>`、`Group` 去重計數，以及 `Session` 在非 404 API 錯誤時絕不誤刪。
5. **Helm 模板、RBAC 與 VAP（P6、D2、S6）**：`templates/controller/` 最小權限（無 `escalate`／萬用字元／`cluster-admin`、`bind` 限三角色、`akuma-credentials` 無讀取權）、VAP 涵蓋 `CREATE`/`UPDATE` 與 `/status`、`/finalize`、受 `controller.enabled` 控制。AC3 實機求值依核可計畫記為未執行，留待 `task-007`。

請獨立重跑測試與 `check-chart.py`，並將結論寫入本目錄 `astra-review-task-006.md`。

<!-- review complete -->
