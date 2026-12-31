# 審查請求 · task-109 部署、dev 範例與 build 腳本

- Implementer sol，run 0141，第 1 輪。Reviewer neon 依 [核可與指派紀錄](../03-approval/sign-off.md) 接手。
- 審查版本為 `4de6f0404d99694866df132e7803dd466e4ab69e` 加上本次核可的 20 個產品與測試檔案差異。以 `git diff HEAD` 核對修改，以 `git ls-files --others --exclude-standard` 查新增檔案。
- [核可計畫 v1](../01-planning/opus-plan-task-109.md) · [任務與驗收條件](../../../phases/phase-1/tasks/task-109-deployment-examples-build-and-k8s-138.md) · [測試報告](../04-testing/sol-report-task-109.md)

| 範圍 | 待審檔案 |
| --- | --- |
| Helm | `deploy/helm/platform-suite/Chart.yaml`、`values.yaml`、`templates/NOTES.txt`、`templates/gateway/_ingress.tpl`、`deployment.yaml`、`ingress.yaml` |
| 範例、建置與本機開發 | `deploy/examples/dev-owner.yaml`、`deploy/gcp/build-images.sh`、`deploy/dev/dev-setup.sh` |
| E2E 版本與離線覆蓋 | `tests/e2e/run.sh`、`tests/e2e/README.md`、`tests/e2e/live/install.mjs`、`tests/e2e/offline/run.sh`、`chart_test.py`、`guards_test.py`、`examples_test.py`、`build_images_test.py` |
| Controller 與 Console | `crates/platform-controller/src/testing.rs`、`web/src/api/watch.ts`、`web/src/api/watch.test.ts` |

## 審查重點

- 核對 Ingress 參數驗證、既有 TLS 清單、萬用字元主機、origin 順序及去重、cookie 與安裝說明。確認明確的 HTTP 測試模式和 watch ID 與瀏覽器 secure context 的相容性。
- 比對 `dev-owner.yaml` 與 CRD、平台雜湊驗證和 controller 產生的 RoleBinding。核對 bootstrap 前提、套用和移除的註解。
- 檢查 image build 的參數驗證、固定順序、路徑引用、失敗處理，以及成功後列出的 Docker 和 Helm 指令。
- 確認 preflight image、Helm 版本條件、安裝檢查允許的 minor 版本、kind 配置與全 phase 共通測試。

<!-- review complete -->
