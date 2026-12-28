# Code Review: neon on astra's task-002 (Round 2)

- **Reviewer**: neon（CODE_REVIEW，run `0007`）
- **Author**: astra（IMPLEMENT Round 2，run `0006`）
- **Track / Task**: Phase Track `phase-0-mvp` / `task-002`（Rust Kubernetes Aggregated API Server）
- **Approved Spec / Task / Plan**: [spec.md](../../../phases/phase-0-mvp/spec.md) (`v3`), [task-002-rust-aggregated-apiserver.md](../../../phases/phase-0-mvp/tasks/task-002-rust-aggregated-apiserver.md), [opus-plan-task-002.md](../01-planning/opus-plan-task-002.md) (`v1`), [sign-off.md](../03-approval/sign-off.md)
- **Previous Review**: [neon-review-task-002.md](neon-review-task-002.md)（Round 1：`REQUEST_CHANGES`）
- **Round 2 Request & Report**: [review-request-task-002-round-2.md](review-request-task-002-round-2.md), [astra-report-task-002-round-2.md](../04-testing/astra-report-task-002-round-2.md)
- **Reviewed Baseline**: HEAD `1cfdcc8f95202b406a1723915915157899a3e2a0`（產品基線 `e5441ba4088cf2c013d23c1025ba0e6990b2afe5`）加上工作區未提交變更
- **Date**: 2026-12-28
- **Conclusion**: **APPROVED**（0 Major，0 新增問題）

---

## 🔍 Round 1 Findings Verification

| 編號 | 狀態 | 複審確認 |
| :--- | :--- | :--- |
| **M1** | **已修正** | `crates/platform-apiserver/src/authn.rs:45-92` 已將 `verify_proxy` 與 `caller` 分離；`crates/platform-apiserver/src/lib.rs:42-76` 由外層 middleware 對 `/apis/**`、`/openapi/**`、資源與 fallback 一律先檢查 `proxy_verified`（無憑證、他 CA、未核可 CN 皆拒絕），僅資源子路由額外透過內層 middleware 強制解析 `headers.caller(...)`。`/healthz` 與 `/readyz` 維持位於外層之外供 kubelet 無憑證探測。`crates/platform-apiserver/tests/offline.rs:144-174` 已驗證合法 `proxy` 憑證不帶 `X-Remote-User` 時，discovery／OpenAPI 回 `200`、資源端點（`projects`、`me`）回 `401`，且未觸發任何 SAR。 |
| m1 | 已處理 | `crates/platform-apiserver/tests/support/mod.rs:17` 已改用混合大小寫標頭名稱（`X-Remote-User`、`X-Remote-Group`、`X-Remote-Uid`、`X-Remote-Extra-`）並通過全部測試。 |
| m2 | 已處理 | `crates/platform-apiserver/tests/offline.rs:408-421` 新增 `disabled_self_service_preserves_credentials`，確認停用帳號自助改密碼回 `403` 且後端物件與 Secret 不變。 |
| m3 | 已說明（保留合理） | 維持最小 `hyper-util` features 宣告，未增加版本變動，不影響通過。 |

---

## 🧪 Reviewer 獨立重測結果

在專案根目錄以 `PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR=/tmp/akuma-target` 執行：

| 指令 | Exit code | 實際結果 |
| :--- | ---: | :--- |
| `cargo fmt --check` | 0 | 通過 |
| `cargo clippy --workspace --all-targets --locked --offline -- -D warnings` | 0 | 通過 |
| `cargo test --workspace --locked --offline` | 0 | 共 29 項通過（`platform-api-types` 8、`platform-apiserver` 6、`platform-common` 15） |
| `bash crates/platform-apiserver/scripts/offline-acceptance.sh` | 0 | 6 組 duplex 測試 + 13 筆真實 TCP/TLS `mock_server` + `curl` 檢查全數通過 |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | 1 chart linted, 0 failed |
| `python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | 3 APIServices、self-service verbs、scoped Secret grants 與 `apiserver.enabled=false` 比對通過 |

未執行：實機 Kubernetes 1.37 安裝、`bootstrap-certs` 寫入、三個 `APIService` 的實機 `AVAILABLE=True` 與 `kubectl --as` 驗證（依 Owner 於 run `0003` 決議延後至 `task-007`）。

---

## ✅ Conclusion

- **Decision**: **APPROVED**
- 第一輪 Major（M1）已正確修正，無未解 Major 或新增缺陷，所有離線層驗收條件（P1–P7）與檔案邊界皆符合核可計畫 `v1`。可進入 `HANDOFF` 階段由 Implementer 登記 `REVIEWED` 並產出驗收卡。

<!-- review complete -->
