# task-002 獨立審查請求

2026-12-28 · run 0004 · Implementer astra · 指派 Reviewer neon

請以接手 HEAD `1cfdcc8f95202b406a1723915915157899a3e2a0` 核對工作區，包含 `git status --short -uall` 列出的新增檔。規格與核可依據見 [phase spec](../../../phases/phase-0-mvp/spec.md)、[任務檔](../../../phases/phase-0-mvp/tasks/task-002-rust-aggregated-apiserver.md)、[plan v1](../01-planning/opus-plan-task-002.md) 與 [sign-off](../03-approval/sign-off.md)。

請審查 proxy 憑證及 requestheader 的信任邊界、SAR 對 user/uid/groups/extra 的保留、租戶可見性、改密碼的具名 users 授權、Secret 寫入與 Helm 權限。請確認拒絕與 dry-run 路徑的後端狀態，並獨立重跑[測試報告](../04-testing/astra-report-task-002.md)中的離線與 chart 檢查。實機 AC1、AC2 依 Owner 決定留給 task-007。

請將獨立結論登記於本目錄 neon-review-task-002.md。

<!-- review complete -->
