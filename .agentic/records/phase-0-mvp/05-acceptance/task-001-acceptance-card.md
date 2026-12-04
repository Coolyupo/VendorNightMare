# Acceptance Card: task-001 (v1)

- **Task**: `task-001` — Foundation (Workspace, 8 CRDs `*.akuma.io` + `Session`, `platform-common`, Dockerfiles, Helm Skeleton, `deploy/dev`)
- **Reviewed Delivery Commit**: `fa64a6b` (Round-2 Code Review `APPROVED` by Claude)
- **Card Version**: `v1` (2026-12-04)
- **Walkthrough**: [walkthrough.md](walkthrough.md)
- **Sign-Off**: [sign-off.md](../03-approval/sign-off.md)

```text
── 驗收卡 task-001 ──────────────────────────
版本：commit fa64a6b；卡片 v1
前置：在 WSL2 Ubuntu 進入專案根目錄（已備妥 Rust、kubectl 連上 K8s 1.37 叢集、helm v4.3.2），執行 `export CARGO_TARGET_DIR=/tmp/akuma-target`
請逐條確認：
1. 執行 `cargo test --locked --workspace && cargo run -p platform-api-types --bin crdgen -- --check --out deploy/crds --helm-out deploy/helm/platform-suite/crds` → 應看到 23 個單元測試全數通過（8 `platform-api-types` + 15 `platform-common`），且 `deploy/crds/` 與 `deploy/helm/platform-suite/crds/` 兩份磁碟 CRD 檔案完全一致（8 個 `.yaml`）
2. 執行 `./deploy/dev/dev-setup.sh apply-crds` → 應看到 8 個 `*.akuma.io` CRD 無警告套用完成且全部進入 `condition=Established`
3. 執行實機規則驗證：`kubectl apply --dry-run=server -f deploy/dev/seed-alice.yaml` 應 4 個物件全通過；再試 `echo '{"apiVersion":"iam.akuma.io/v1alpha1","kind":"User","metadata":{"name":"bob"},"spec":{"credentialSecretRef":{"namespace":"platform-system","name":"user-bob"}}}' | kubectl apply --dry-run=server -f -` → 應被 CEL 拒絕並顯示 `must be 'akuma-credentials'`
4. 執行 `helm lint deploy/helm/platform-suite -n platform-system && helm install --dry-run=server platform-suite ./deploy/helm/platform-suite -n platform-system --create-namespace` → 應看到 `0 chart(s) failed` 與 `Dry run complete`，且渲染清單只包含 `Namespace/akuma-credentials`（帶 `helm.sh/resource-policy: keep`）與 `ClusterRoleBinding/akuma-platform-admins`（不含 `Namespace/platform-system`）
回覆範例：「task-001 ok」／「task-001 第 4 條不對：<你看到的>」
──────────────────────────────────────────
```
