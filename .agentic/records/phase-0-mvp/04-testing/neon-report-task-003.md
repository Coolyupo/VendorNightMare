# task-003 實作測試報告

2026-12-28 · phase-0-mvp · Implementer neon · run 0013 · plan v1

- **接手 HEAD**：`a634c20897b4f48656e04a35ad8ab3bb7cc0aa91`（初始工作區乾淨）
- **產品基線（`base_commit`）**：`fbc9c77253e152d67a2f2ed7186c93440acbdd23`
- **核可計畫**：[astra-plan-task-003.md](../01-planning/astra-plan-task-003.md)（`v1`）

## 變更範圍（嚴格限於 Target Files）

| 路徑 | 變更內容 |
| --- | --- |
| `crates/platform-gateway/Cargo.toml` | 新增 gateway 執行期與測試相依（全數沿用 `Cargo.lock` 既有鎖定版本，無新外部套件） |
| `crates/platform-gateway/src/` | 實作 `config.rs`、`clock.rs`、`security.rs`、`audit.rs`、`rate_limit.rs`、`cache.rs`、`ws_registry.rs`、`backend.rs`、`state.rs`、`auth.rs`、`proxy.rs`、`ws_watch.rs`、`ws_exec.rs`、`lib.rs`、`main.rs`、`tests.rs` |
| `deploy/helm/platform-suite/templates/gateway/` | 移除 `_placeholder.tpl`；新增 `deployment.yaml`、`service.yaml`、`rbac.yaml`、`ingress.yaml`（受 `gateway.enabled` 控制） |
| `Cargo.lock` | 僅更新 `platform-gateway` 的直接相依清單，既有套件版本皆未變動 |

### 可選 TLS Ingress 啟用參數

`deploy/helm/platform-suite/templates/gateway/ingress.yaml` 預設不啟用（沿用 `values.yaml` 不改動共用檔），可透過 Helm `--set` 啟用：

```bash
helm template suite deploy/helm/platform-suite -n platform-system \
  --set gateway.ingress.enabled=true \
  --set gateway.ingress.host=console.example.com \
  --set gateway.ingress.tlsSecretName=platform-gateway-tls \
  --set gateway.ingress.className=nginx
```

## 測試結果

於專案根目錄 `/mnt/g/VendorNightmare` 執行；Rust 指令使用 `PATH="$HOME/.cargo/bin:$PATH"`、`CARGO_TARGET_DIR=/tmp/akuma-target`。

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `cargo fmt --all -- --check` | 0 | 格式檢查通過 |
| `cargo clippy --locked --offline -p platform-gateway --all-targets -- -D warnings` | 0 | 0 warning、0 error |
| `cargo test --locked --offline -p platform-gateway auth_contract` | 0 | 3 passed, 0 failed（providers、login、Cookie 屬性、SHA-256 Session、cache miss GET、過期 401、readyz 503→200、統一 401、429 限流與恢復、audit 遮蔽、CSRF / Origin / Content-Type、logout） |
| `cargo test --locked --offline -p platform-gateway proxy_contract` | 0 | 4 passed, 0 failed（即時群組更新、header 剝除、禁用與 `system:*` 身分零上游呼叫、`*/proxy` 與編碼繞過 403/400 零上游呼叫、合法名為 `proxy` 物件放行、成功與錯誤皆覆寫 `nosniff` 與 `CSP: sandbox`） |
| `cargo test --locked --offline -p platform-gateway websocket_contract` | 0 | 3 passed, 0 failed（`/ws/watch` 與 `pods/exec` 缺失/錯誤 Origin 皆 403、雙 watch 訂閱與取消、exec 子協定與雙向 channel frame、logout / Session watcher Delete / relist 消失 / 到期立即終止上下游與清理登記，對照 Session 維持正常） |
| `cargo test --locked --offline --workspace` | 0 | 全工作區 39 passed, 0 failed（`platform-api-types` 8、`platform-apiserver` 6、`platform-common` 15、`platform-gateway` 10） |
| `cargo run --locked --offline -p platform-gateway -- --help` | 0 | 正常輸出 CLI 選項與環境變數（`AKUMA_LISTEN_ADDR`、`AKUMA_ALLOWED_ORIGINS`、`AKUMA_STATIC_DIR` 等） |
| `helm lint deploy/helm/platform-suite -n platform-system` | 0 | `1 chart(s) linted, 0 chart(s) failed` |
| `helm template suite deploy/helm/platform-suite -n platform-system --show-only templates/gateway/{deployment,service,rbac}.yaml` | 0 | 核對 selector、port 8080、`healthz`/`readyz` probe、`AKUMA_ALLOWED_ORIGINS`、non-root / RuntimeDefault / drop ALL、所有 Binding 皆綁定 `platform-system/platform-gateway` SA |
| `helm template suite deploy/helm/platform-suite -n platform-system --set gateway.ingress.enabled=true --set gateway.ingress.host=console.example.com --set gateway.ingress.tlsSecretName=platform-gateway-tls --set gateway.ingress.className=nginx --show-only templates/gateway/ingress.yaml` | 0 | 產出含 `tls.secretName: platform-gateway-tls`、host `console.example.com`、backend `platform-gateway:8080` 之 Ingress |
| `helm template suite deploy/helm/platform-suite -n platform-system --set gateway.enabled=false \| grep -n "platform-gateway"` | 0（無匹配） | 停用時不渲染任何 gateway 資源 |
| Python YAML RBAC S6 驗證腳本（檢查 `templates/gateway/rbac.yaml`） | 0 | `ClusterRole/platform-gateway` 僅含 core `users`/`groups` `impersonate` 與 `iam.akuma.io` `users`/`groups` `get/list/watch`；`secrets` 僅限 `akuma-credentials` 之 `get`；無 `serviceaccounts` impersonation 或 `platform-system` Secret 權限 |
| `git diff --check` | 0 | 無空白與衝突標記異常 |

## 離線測試架構說明

- 測試使用 `tokio::io::duplex` 搭配真實 `build_router`、Hyper HTTP/1.1 `.with_upgrades()` 與 `tokio-tungstenite` 驅動實際 WebSocket 握手與雙向 frame，不依賴 loopback socket 權限。
- 使用 `ManualClock` 精確測試 Session 過期、限流視窗恢復與 WS 到期中斷；使用 `MockKubeStore`、`MockUpstreamProxy`、`CapturingAuditSink` 驗證上游零洩漏與稽核遮蔽。

## 未執行項目

- **計畫驗收項 5（實機 K8s 1.37+ 叢集部署、TLS 登入、Pod exec、Session 刪除實測與 `kubectl auth can-i`）**：本執行環境無可用 Kubernetes 叢集（`kubectl cluster-info` 連線 `127.0.0.1:8080` 被拒），故此項**未執行**，留交 Owner 決定後續或於 `task-007` 實機整合補驗。
