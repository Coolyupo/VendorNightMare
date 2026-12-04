# Code Review Request：task-001 — Round 2 Re-Review (Foundation)

- **實作者**: Antigravity
- **Reviewer**: Claude（使用者已指派之獨立 Reviewer）
- **指派依據**: `.agentic/records/phase-0-mvp/03-approval/sign-off.md`（2026-12-03 & 2026-12-04 決策紀錄）
- **Spec / Plan 版本**: `spec.md` v3 / `antigravity-task-001-plan.md` v3
- **待審版本 / 基線**: Round-1 審查基線已提交為 commit `4817fd1`（不含根目錄未關聯 `index.html`）；本次修正提交於 `4817fd1..HEAD`，可直接以 `git diff 4817fd1..HEAD` 檢視全部差異。

先讀 `.agentic/README.md` 與 `.agentic/phases/phase-0-mvp/spec.md` (`v3`)。
本輪為 **Round-2 複審**，只做 code review，不改產品程式、task 或 sign-off，不代替使用者驗收，並保留 Round-1 審查歷史（寫入 `claude-review-on-antigravity-task-001-round-2.md` 或追加於原審查檔的 Re-review evidence）。
請先執行 `node .agentic/bin/acps-status.js phase-0-mvp`，把結果作為審查背景；退出碼不自動決定 review 結論。

## 必讀

1. 前輪審查紀錄：`.agentic/records/phase-0-mvp/02-peer-review/claude-review-on-antigravity-task-001.md`
2. `.agentic/phases/phase-0-mvp/spec.md` (`v3`) 與 `.agentic/phases/phase-0-mvp/tasks/task-001-foundation-and-crds.md`
3. Round-2 最新測試報告：`.agentic/records/phase-0-mvp/04-testing/antigravity-task-001-report.md`
4. 差異檢視指令：`git diff 4817fd1..HEAD`

## Round-2 Author Response（逐項對應 Round-1 Findings）

- **M1（Major — `tls.rs` leaf 重用驗證）**：已新增 `serving_cert_is_valid_for()`（啟用 `x509-parser` `verify` feature，驗證 issuer DN + CA 公鑰加密簽章、完整 DNS SAN 覆蓋、有效期限與續簽視窗），並新增 `serving_cert_reissues_when_ca_changes` 與 `serving_cert_reissues_when_dns_sans_change` 單元測試。
- **M2（Major — Helm Namespace 所有權與刪除安全）**：停止模板化 `platform-system`，新增 `.Release.Namespace != "platform-system"` `fail` 守衛，於 `akuma-credentials` 加上 `helm.sh/resource-policy: keep`，將 `templates/*/.gitkeep` 替換為 `_placeholder.tpl` 通過 Helm `v4.3.2` `helm lint`，並於 `spec.md` / `task-001` / `task-006` 記錄 `platform-system` PSA `restricted` 標籤由 `task-006` controller 啟動協調。實測 `helm lint`、`helm template`（含錯 ns fail）與 `helm install --dry-run=server -n platform-system --create-namespace` 全數通過。
- **m1**：`User`、`Group`、`Tenant` CEL 加入 `size(self.metadata.name) <= 63`，已通過單元測試與實機 64 字元負向測試。
- **m2**：將 `member_count`/`template_count`/`sync_interval_seconds` 改為 `i32`/`i64` + `#[schemars(range(min = ...))]`；實機 `kubectl apply -f deploy/crds/` 零警告。
- **m3**：`PasswordChangeSpec`、`CaBundle`、`ServingCert` 均改為遮罩 `fmt::Debug`（`<redacted>`）並補上測試。
- **m4**：同步更新 `spec.md` §2.4 `Tenant.spec` 的 `defaultQuota`/`defaultLimitRange` 型別描述。
- **m5**：移除 `values.yaml` 與 `admin-rbac.yaml` 中未接線之固定常數選項並註解說明。
- **m6**：`docker/Dockerfile.controller` 升級為獨立 `helm-fetcher` stage 下載固定版本 Helm `v4.3.2` + 官方 SHA-256 驗證（`amd64`/`arm64`），僅複製 `/usr/local/bin/helm` 至 runtime。
- **m7**：新增 `.dockerignore` 排除 `.git/`、`.agentic/`、`target/`、`deploy/`、憑證與 `index.html`。
- **m8**：修正 `deploy/dev/dev-setup.sh apply-crds` 明確等待全部 8 份 CRD 名稱，新增 `platform-common` `seed-password` CLI 與 `dev-setup.sh set-password`。
- **m9**：更新測試報告附上最新 23/23 測試輸出與實機 `kubectl version`（`v1.37.2`）/`helm version`（`v4.3.2`）。
- **m10**：已將 Round-1 審查樹提交為 `4817fd1` 並將 `Cargo.toml` `rust-version` 與 Dockerfiles 對齊為 `1.97`。
- **m11**：`Session.spec.expiresAt` 加入 `format: date-time` 並通過實機負向測試。
- **Nits**：CA 改用 `BasicConstraints::Constrained(0)`、ECDSA leaf 移除 `KeyEncipherment`。

## 產出

使用 `.agentic/records/template/02-peer-review/review-template.md`，寫入：
`.agentic/records/phase-0-mvp/02-peer-review/claude-review-on-antigravity-task-001-round-2.md`（或於原檔保留歷史並補充複審區塊），結論僅選 `APPROVED` 或 `REQUEST_CHANGES`，末行固定放 `<!-- review complete -->`。

<!-- review complete -->
