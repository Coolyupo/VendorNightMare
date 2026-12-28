# task-004 第二輪實作測試報告

Implementer astra · run 0026 · 核可 plan v1 · HEAD `48da80262211a50f299ecafb106f12770aba60d1` 與既有第一輪工作區差異

[第一輪審查](../02-peer-review/neon-review-task-004.md)

| 審查項目 | 處理方式 |
| --- | --- |
| M1.1 下拉選單標籤 | Project、Resource、Theme 使用獨立的 label 與 htmlFor/id 綁定。alice 直達管理頁的測試透過名稱為 Project 的 combobox 查找選項。 |
| M1.2 Monaco 輸入 | 以單行流式 YAML（JSON 表示法）輸入合法文件。以 POST 回應取得新物件與 resourceVersion，再以單行文件更新 spec，並檢查 PUT 回應。保留透過 UI 的刪除檢查。 |
| M1.3 隱藏選項 | 等待 Project 下拉選單內 team-a 選項掛載，再比對選項清單。 |
| m1 子資源萬用比對 | 保留現有星號、具名資源及 `*/subresource` 比對。本輪未新增 `resource/*` 模式。 |
| m2 零副本 rollout | 缺省的 updatedReplicas 與 availableReplicas 以 0 比較，仍檢查 observedGeneration。 |
| m3 密碼成功提示 | 成功訊息以獨立的 status 區塊呈現，錯誤使用 alert。 |

| 指令（從 web/ 執行） | Exit code | 結果 |
| --- | ---: | --- |
| `npm run lint` | 0 | ESLint 通過 |
| `npm run typecheck` | 0 | TypeScript 通過 |
| `npm run build` | 0 | 正式建置成功。Monaco Editor chunk 超過 500 kB 的提示仍在。 |
| `npm test` | 0 | 6 檔、14 項通過 |
| `node --check scripts/browser-check.mjs` | 0 | 腳本語法通過 |
| `npm run check:browser` | 1 | Mock build 成功，HTTP listener 綁定 127.0.0.1 回 EPERM。Chromium 流程未執行。 |

正式 dist 掃描無 MSW、mock worker、測試終端字樣或指定 CDN 字串。未變更依賴與 lockfile，本輪沿用已驗證的離線安裝。瀏覽器檢查待可綁定 loopback 的複審環境執行。真實 Gateway 與 Kubernetes 整合延至 task-007。
