# Code Review Request：task-001 — Foundation (Workspace, 8 CRDs, `platform-common`, Dockerfiles, Helm Skeleton & `deploy/dev`)

- **實作者**: Antigravity
- **Reviewer**: Claude（使用者已指派之獨立 Reviewer）
- **指派依據**: `.agentic/records/phase-0-mvp/03-approval/sign-off.md`（2026-12-03 & 2026-12-04 決策紀錄）
- **Spec / Plan 版本**: `spec.md` v3 / `antigravity-task-001-plan.md` v3
- **待審版本 / 基線**: 未提交工作樹（Git 倉庫尚未建立首次 commit；根目錄既有未關聯檔案 `index.html` 完整保留未修改）

先讀 `.agentic/README.md` 與 `.agentic/phases/phase-0-mvp/spec.md` (`v3`)。
本輪只做 code review，不改產品程式、task 或 sign-off，不代替使用者驗收。
請先執行 `node .agentic/bin/acps-status.js phase-0-mvp`，把結果作為審查背景；退出碼不自動決定 review 結論。

## 必讀

1. `.agentic/phases/phase-0-mvp/spec.md` (`v3`)
2. `.agentic/phases/phase-0-mvp/tasks/task-001-foundation-and-crds.md`
3. `.agentic/records/phase-0-mvp/01-planning/antigravity-task-001-plan.md` (`v3`)
4. `.agentic/records/phase-0-mvp/03-approval/sign-off.md`
5. `.agentic/records/phase-0-mvp/04-testing/antigravity-task-001-report.md`
6. 實際新增/修改檔案清單：
   - `.gitignore`
   - `Cargo.toml`、`Cargo.lock`
   - `crates/platform-api-types/{Cargo.toml,src/{lib,common,iam,tenancy,console,catalog,aggregated}.rs,src/bin/crdgen.rs}`
   - `crates/platform-common/{Cargo.toml,src/{lib,identity,password,tls,k8s,tracing_init}.rs}`
   - `crates/platform-controller/{Cargo.toml,src/main.rs}`
   - `crates/platform-apiserver/{Cargo.toml,src/main.rs}`
   - `crates/platform-gateway/{Cargo.toml,src/main.rs}`
   - `deploy/crds/*.yaml`（8 份生成之 `*.akuma.io` CRD）
   - `docker/{Dockerfile.rust,Dockerfile.controller,Dockerfile.gateway}`
   - `deploy/helm/platform-suite/{Chart.yaml,values.yaml,crds/*.yaml,templates/common/{namespaces,admin-rbac}.yaml,templates/{controller,apiserver,gateway,catalog,preflight}/.gitkeep}`
   - `deploy/dev/{kind-config.yaml,seed-alice.yaml,dev-setup.sh}`

## 審查重點

- 是否完整落實 `spec.md` v3 與前次 Plan Review 項目（C1–C6、S1/S4/S6、D2/D4/D7、4b、Section 7）。
- CRD 結構化 OpenAPI v3 Schema、CEL `x-kubernetes-validations` 與靜態成本預算（已修正實機回報之 `Group`/`Tenant` `.all()` CEL 成本超標問題，改用陣列 `maxItems` + item 層級 `pattern`/`maxLength: 63`，並於實機叢集驗證 8 份 CRD 全數 `ESTABLISHED=True` 且負向測試攔截生效）。
- `platform-common::identity` 與 `platform-common::password` 安全性（`system:`/`oidc:`/冒號阻擋、`akuma:` 前綴、Argon2id 參數與 `akuma-credentials` namespace 強制鎖定）。
- `platform-common::tls` 自建 CA bootstrapper 的並發 `AlreadyExists` 競態處理（D7）、憑證續簽檢查與 `DynamicCertResolver` 熱重載。
- Helm Chart 骨架（`templates/common/` 隔離 `akuma-credentials` 與 `akuma:admins` 綁定）與 Dockerfiles（`Dockerfile.controller` 固定版本 `helm`、non-root 使用者、`Dockerfile.gateway` `web/dist` 建置掛鉤）。
- 測試證據是否誠實區分已執行之 WSL2 單元/靜態測試與尚未執行之實機 `kubectl`/`helm`/`docker` 檢查。

## 產出

使用 `.agentic/records/template/02-peer-review/review-template.md`，寫入：
`.agentic/records/phase-0-mvp/02-peer-review/claude-review-on-antigravity-task-001.md`
Finding 附 `path:line`、問題、影響與建議，分 Major / Minor。
結論僅選 `APPROVED` 或 `REQUEST_CHANGES`；未解 Major 不得 APPROVED。
審查檔與 review request 末行固定放 `<!-- review complete -->` 作為定稿標記。

<!-- review complete -->
