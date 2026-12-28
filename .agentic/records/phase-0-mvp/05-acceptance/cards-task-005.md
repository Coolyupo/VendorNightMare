# task-005 驗收卡 v1

核可 plan v1 · 第一輪。驗收版本為 HEAD `af613610` 加上 neon 於 run 0038 審查通過的工作區差異。

請在同一個 Bash 工作階段從下列設定開始。需要 PATH 中有 Helm v4.3.2，且可綁定本機 loopback。

```bash
cd /mnt/g/VendorNightmare
export PATH="$HOME/.cargo/bin:$PATH" CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-/tmp/akuma-target}"
```

1. **來源同步（AC1）**：執行下列指令 → exit 0，`5 passed; 0 failed`。涵蓋兩個版本各一個含 digest 的 template、schema 擷取、重跑不增生、digest 錯誤與下載失敗時保留既有 template 並寫入 condition。

   ```bash
   cargo test --offline --locked -p platform-controller catalog_source
   ```

2. **部署、升級、刪除與越界拒絕（AC2、AC3 模擬層）**：執行下列指令 → exit 0，`8 passed; 0 failed`，其中 `catalog_release_deploys_upgrades_and_deletes_as_the_deployer` 與 `catalog_release_rejects_cluster_scoped_and_cross_namespace_charts` 都是 `ok`。後者確認 ClusterRole、CRD、跨 namespace 物件皆為 `Failed/Forbidden`，且沒有寫入任何物件。

   ```bash
   cargo test --offline --locked -p platform-controller catalog_release
   ```

3. **Console（AC4）**：執行下列指令 → exit 0，`9 passed`。涵蓋 schema 表單與 YAML 安裝、升級、刪除、切換 Project、唯讀使用者與伺服器拒絕訊息。

   ```bash
   npm --prefix web test -- src/features/catalog
   ```

4. **RBAC（S4、4b）**：執行下列指令 → 第一段印出的 `impersonate` 規則只含 `serviceaccounts` 與 `resourceNames: ["akuma-catalog-deployer"]`；第二段印出 `PASS`，代表使用者密碼 Secret 被拒絕授權。

   ```bash
   helm template suite deploy/helm/platform-suite -n platform-system \
     --show-only templates/catalog/rbac.yaml | grep -B3 'impersonate"'
   helm template suite deploy/helm/platform-suite -n platform-system \
     --set 'catalog.authSecretNames={user-admin}' 2>&1 | grep -q 'must not include user password' && echo PASS
   ```

5. **整體回歸**：執行下列指令 → 整體 exit 0；Rust 共 55 項、web 共 23 項通過，Helm 顯示 `0 chart(s) failed`。

   ```bash
   cargo fmt --all -- --check &&
   cargo clippy --offline --locked -p platform-controller --all-targets -- -D warnings &&
   cargo test --offline --locked --workspace &&
   helm lint deploy/helm/platform-suite -n platform-system &&
   (cd web && npm run lint && npm run typecheck && npm run build && npm test)
   ```

**不在本卡範圍**：實機叢集隔離與 `kubectl auth can-i` 尚未執行，依 Owner 於 run 0036 的核可留待 task-007。第 2 條是模擬 Kubernetes API 的結果，不能當作實機證據。
