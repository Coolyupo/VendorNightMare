# task-002 驗收卡 v2

審查版本為 HEAD `1cfdcc8` 加上第二輪工作區差異。請在同一個 Bash 工作階段從專案根目錄執行。需要已快取依賴的 Rust 工具鏈、Helm、Python 3 與 PyYAML。

```bash
cd /mnt/g/VendorNightmare
export PATH="$HOME/.cargo/bin:$PATH"
export CARGO_TARGET_DIR=/tmp/akuma-target
```

1. 執行 TLS 與 API 行為驗證 → 6 組測試通過。合法 proxy 憑證單獨讀取 discovery、OpenAPI 為 200，讀取 projects、me 為 401。alice 的 Table 只含 team-a；租戶 admin 建立 namespace 為 201，帶有租戶與 baseline 標籤，重複建立為 409。跨帳號寫偏好為 400，未授權改密碼為 403；成功改密碼後可驗證儲存的雜湊，停用帳號遭拒且 Secret 維持原值。

   ```bash
   bash crates/platform-apiserver/scripts/offline-acceptance.sh
   ```

2. 檢查 Helm 渲染與授權 → lint 顯示 0 failed；檢查腳本確認三個 APIService、self-service verbs、限於 akuma-credentials 的 Secret 權限及停用 apiserver 的結果。

   ```bash
   helm lint deploy/helm/platform-suite -n platform-system &&
   python3 crates/platform-apiserver/scripts/check-chart.py
   ```

3. 執行 workspace 檢查 → fmt 與 Clippy 退出碼為 0，測試共 29 項通過（api-types 8、apiserver 6、common 15）。

   ```bash
   cargo fmt --check &&
   cargo clippy --workspace --all-targets --locked --offline -- -D warnings &&
   cargo test --workspace --locked --offline
   ```
