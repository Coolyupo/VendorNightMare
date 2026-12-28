# task-006 獨立程式碼複審

- Reviewer **astra** · Implementer **neon** · run `0047` · round 2 · 2026-12-28
- 依據為 [plan v1](../01-planning/opus-plan-task-006.md)、[第一輪審查](astra-review-task-006.md)、[本輪審查請求](review-request-task-006-round-2.md) 與 [實作測試報告](../04-testing/neon-report-task-006-round-2.md)。
- 產品基線 `50e558f543c283146311a55b2160d834e70d4b64`，工作區 HEAD `aa4637a4bf85b2851a2e7d57142250a1077d69d9`。已核對 `git diff` 和未追蹤檔案，產品變更在核可範圍內。ACPS 狀態顯示計畫已核可，程式碼審查與驗收尚未通過。

## 前輪項目與 Major

1. **OPEN — P5 仍可能出現兩個 leader。** 單次續約卡住已受期限約束，新增回歸測試通過。但 `crates/platform-controller/src/leader.rs:351` 在收到成功回應時重設 `last_renewed`，備援副本則由第一次看到寫入結果開始算 15 秒（`leader.rs:212`、`leader.rs:222`）。例如以最後一次成功的 Lease 寫入為第 0 秒，備援於第 1 秒看到更新，原 leader 於第 7 秒才收到成功回應。這次 RPC 在原期限內完成。若下一次續約卡住且沒有寫入，備援可在第 16 秒接手，原 leader 到第 17 秒才通知停止。這段重疊可讓兩個副本同時寫入 Controller 管理的資源。建議以成功寫入請求的本機送出時間為續約期限起點，並用虛擬時間測試「先寫入、延遲回應成功、下一次續約卡住」，驗證原 leader 在備援接手前停止。此時間線由程式碼核對，現有測試只延遲第一次續約。 [Kubernetes client-go 對 Lease 與單一寫入者保證的說明](https://pkg.go.dev/k8s.io/client-go/tools/leaderelection#section-documentation)
2. **CLOSED — AC2／P3 改掛時的舊租戶撤權。** `crates/platform-controller/src/reconcilers/namespace.rs:250` 在改寫管理註解及套用新策略前撤銷舊成員綁定。回歸測試確認 PSA 及 NetworkPolicy 寫入失敗時舊綁定已撤銷，新租戶在策略恢復後才獲權。

## Minor

無。

## 獨立驗證

| 指令 | Exit code | 結果 |
| --- | ---: | --- |
| `cargo test --locked --offline -p platform-controller testing::` | 0 | 13 項通過，含兩項新增回歸測試。AC1、AC2 與 AC4 的離線案例通過。 |
| `cargo fmt --check`、`cargo clippy --workspace --all-targets --locked --offline -- -D warnings`、`git diff --check` | 0 | 全數通過。 |
| `helm lint deploy/helm/platform-suite -n platform-system`、`python3 crates/platform-controller/scripts/check-chart.py`、`python3 crates/platform-apiserver/scripts/check-chart.py` | 0 | 全數通過，涵蓋 RBAC、VAP 與 VAP Binding 靜態渲染。 |
| `cargo test --workspace --locked --offline` | 101 | Controller 16 項通過，10 項既有 Catalog 測試在 `catalog.rs:2346` 因環境禁止綁定本機連接埠而中斷。 |

AC3 實機驗證依 Owner 在 run `0043` 的核可留待 task-007。

## Verdict

**REQUEST_CHANGES**

<!-- review complete -->
