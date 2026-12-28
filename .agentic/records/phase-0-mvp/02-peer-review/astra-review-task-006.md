# task-006 獨立程式碼審查

- Reviewer **astra** · Implementer **neon** · run `0045` · round 1 · 2026-12-28
- 審查依據為 [task-006](../../../phases/phase-0-mvp/tasks/task-006-platform-controller.md)、[plan v1](../01-planning/opus-plan-task-006.md)、[review request](review-request-task-006.md) 與 [Owner 核可紀錄](../03-approval/sign-off.md)。
- 產品基線為 `50e558f543c283146311a55b2160d834e70d4b64`，審查工作區的 HEAD 為 `aa4637a4bf85b2851a2e7d57142250a1077d69d9`。已逐一核對追蹤差異與未追蹤的新檔。產品變更均位於已核可的 Controller crate 與 Helm Controller templates。
- ACPS 狀態工具顯示 task-006 已核可計畫，等待程式碼審查與驗收。使用 `node .agentic/bin/acps-status.js phase-0-mvp` 查驗，因根目錄沒有供 `npm run` 使用的 `package.json`。

## Major

1. **Lease 續約請求卡住時，leader 會超過 10 秒仍繼續工作（P5）。** `crates/platform-controller/src/leader.rs:326` 直接等待 `replace(...).await`。續約期限只在開始等待前及請求回傳後檢查，kube-client 預設也沒有 read timeout。若單次續約遲遲未回應且 Lease 沒有更新，原 leader 不會發出失聯通知，其他副本可於 15 秒後取得 Lease，此時兩邊都能執行協調。建議讓續約 RPC 受上次成功續約起算的絕對期限約束，期限一到就通知主程序停止工作，並以虛擬時間和延遲回應測試涵蓋此情況。現有測試涵蓋立即回傳 500 的情況。
2. **Namespace 改掛後，策略寫入失敗會保留舊租戶的存取權（AC2／P3）。** `crates/platform-controller/src/reconcilers/namespace.rs:249` 先將註解改成新租戶，然後才寫 PSA 和 NetworkPolicy（`namespace.rs:269`、`namespace.rs:285`），最後在 `namespace.rs:339` 更新成員 RoleBinding。若策略寫入失敗，函式提前返回，舊租戶仍保有原有 RBAC，即使 Namespace 已歸新租戶。建議在改掛時先撤銷舊租戶的受管成員綁定，確認撤銷成功後再更新管理註解，並在 PSA 與 NetworkPolicy 就緒後才授予新權限。既有測試分別覆蓋成功改掛與新 Namespace 的策略寫入失敗，建議補上改掛途中失敗時的撤權斷言。[Kubernetes RBAC 規則](https://kubernetes.io/docs/reference/access-authn-authz/rbac/)

## Minor

無。

## 驗收與獨立驗證

| 條件 | 審查結果 |
| --- | --- |
| AC1／P1 | 離線測試通過，涵蓋空叢集引導、既有使用者、重試保留既有 Secret 與 `platform-system` PSA 標籤。 |
| AC2／P2–P3 | 受管資源與正常撤權的離線測試通過。改掛途中失敗的撤權有 Major。 |
| AC3 | VAP 與 VAP Binding 的靜態渲染檢查通過。Owner 於 run 0043 核可將 PSA 拒絕 Pod 與 VAP 實機求值延至 task-007，本輪未執行。 |
| AC4／P4 | 離線測試通過，涵蓋停用與刪除時清理 Session、刪除時清理固定名稱的 Secret，以及 API 錯誤時的處理。停用時依核可計畫保留密碼 Secret。 |
| P5 | CA/TLS/caBundle 與既有 Leader Election 離線測試通過。續約請求逾期未回應有 Major。 |
| P6 | 格式、Clippy、Helm lint、兩支 chart 檢查腳本均通過。完整工作區測試受執行環境限制，結果如下。 |

| 指令 | Exit code | 結果 |
| --- | ---: | --- |
| `cargo test --locked --offline -p platform-controller testing::` | 0 | task-006 的 11 項測試全部通過。 |
| `cargo test --workspace --locked --offline` | 101 | API types 8、API server 6、common 15、Controller 14 項通過。10 項既有 Catalog 測試在 `crates/platform-controller/src/reconcilers/catalog.rs:2346` 綁定 loopback listener 時發生 `Operation not permitted`，測試主體未完成。 |
| `cargo test --locked --offline -p platform-gateway` | 0 | 補跑完整工作區測試中尚未執行的 Gateway，13 項通過。 |
| `cargo fmt --check`、`cargo clippy --workspace --all-targets --locked --offline -- -D warnings`、`git diff --check` | 0 | 全部通過。 |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart 通過。 |
| `python3 crates/platform-controller/scripts/check-chart.py`、`python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | Deployment、RBAC、VAP/VAP Binding、停用開關與 API server chart 檢查通過。 |

## Verdict

**REQUEST_CHANGES**

<!-- review complete -->
