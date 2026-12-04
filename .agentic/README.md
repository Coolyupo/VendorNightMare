# Agent-Cooperative Project Specification (ACPS)

ACPS 保存需求、規格（SPEC）、規劃（Plan）、核可（Sign-Off）、實作、獨立 Code Review 與使用者實機驗收紀錄，讓不同 Agent（**Antigravity**、**Claude**、**Codex** 等）能安全分工並接手同一個任務。

## 目前流程：Phase Track — `phase-0-mvp`（Stage 1 MVP）

**專案目前處於 `phase-0-mvp`（Custom Kubernetes Management Suite — Stage 1 MVP）開發階段。**
所有參與本專案的 Agent（含 Antigravity、Claude、Codex）均依循 Phase Track 流程協作；Maintenance Track 保留供日後系統上線進入維護期後使用。

**Phase SPEC & Task 建檔 → Planning → 使用者核可 Plan 並指派執行 / 審查 Agent → 實作與測試 → 另一位獨立 Agent Code Review → 交付驗收卡 → 使用者實機驗收通過 → Task 結案。**

- Plan 僅由使用者審閱與核可；`02-peer-review/` 僅存放實作完成後的獨立 Code Review（不進行 Agent 之間的 Plan Peer Review）。
- 每項 Task 皆須依序通過三道獨立關卡：`APPROVED`（Plan 核可且已指派執行者）、`REVIEWED`（未參與實作之獨立 Reviewer 給出 `APPROVED`）、`USER VERIFIED`（使用者實機驗收整張驗收卡通過），三關皆備方可標記 `DONE`。

## 目錄結構

```text
.agentic/
├── README.md
├── bin/                                    # agent-sync.js、acps-status.js
├── config/                                 # 各 Agent 指示來源（antigravity / claude / codex / ...）
├── phases/
│   ├── phase-0-mvp/                        # 目前有效：Stage 1 MVP
│   │   ├── spec.md                         # 單一架構與介面契約來源（支援並行開發與 Mock）
│   │   └── tasks/                          # task-001-<slug>.md ~ task-NNN-<slug>.md
│   └── template/                           # Phase SPEC / Task 範本
├── records/
│   ├── phase-0-mvp/                        # 目前有效 Phase 的完整執行紀錄
│   │   ├── 01-planning/                    # <planner>-plan.md / <planner>-task-NNN-plan.md
│   │   ├── 02-peer-review/                 # review-request.md、<reviewer>-review-on-<author>-task-NNN.md
│   │   ├── 03-approval/                    # sign-off.md（三關 checkbox 唯一來源）
│   │   ├── 04-testing/                     # <implementer>-task-NNN-report.md、evidence/
│   │   └── 05-acceptance/                  # task-NNN-acceptance-card.md、walkthrough.md
│   └── template/                           # 共用 plan / review / testing / acceptance 範本
└── maintenance/                            # 保留供未來上線維護期使用（目前非主要軌道）
```

## 共用協作規則

- **核可與指派**：只有使用者能核可 Plan、指派執行 Agent 與指定 Reviewer Agent；Planning Agent 不自動成為執行者，未取得核可與指派前不得撰寫產品程式碼。
- **獨立審查**：Reviewer 必須是**未參與該 task 實作的另一位 Agent**（例如 Antigravity、Claude、Codex 交叉審查）。Review request 與 Review 檔末行固定加上 `<!-- review complete -->` 作為定稿標記。
- **檔案邊界與單一寫入者**：只修改核可 task 的 Target Files；共用檔（如根目錄 `Cargo.toml`）同時間只能有一位 writer。擴大範圍或變更介面契約須更新 `spec.md` / plan 並取得使用者核可。
- **保留他人變更**：保留工作區內其他 task、使用者或 Agent 的未提交變更，記錄接手基線與本次差異。
- **Mock 與實機驗收區隔**：前置依賴尚未完成時可依 `spec.md` 契約建立 mock 並行開發，但 mock 測試不可充當實機整合或使用者驗收證據。
- **誠實回報測試**：只回報實際觀察到的測試結果；使用者回報須註明來源，未執行項目須明列。

## 狀態查詢

```bash
node .agentic/bin/acps-status.js phase-0-mvp   # 查詢目前有效 Phase（phase-0-mvp）三關狀態
node .agentic/bin/acps-status.js               # 查詢 Maintenance Track（若未來啟用）
```

狀態工具僅為唯讀摘要，不會授權、驗收或自動結案。退出碼 `0` 表示無已審未驗收項目、`1` 表示等待使用者驗收、`2` 表示紀錄缺失或不一致。

## Agent 設定同步

```bash
node .agentic/bin/agent-sync.js --agent <antigravity|claude|codex|kiro|grok|generic>
node .agentic/bin/agent-sync.js --save
```

`--agent` 會移除其他已掛載設定再啟用指定 Agent；修改已掛載設定後用 `--save` 寫回 `.agentic/config/`。修改 `.agentic/config/` 來源設定時，也請同步更新任何已掛載的根目錄副本。
