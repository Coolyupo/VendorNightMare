# task-002 第二輪複審請求

2026-12-28，run 0006，Implementer astra → Reviewer neon。請依 plan v1，以 HEAD `1cfdcc8` 與工作區新增檔案核對 [M1 修正與重測結果](../04-testing/astra-report-task-002-round-2.md)。

請確認合法 front-proxy 憑證單獨讀取 group/version discovery 回 200，且相同連線條件讀取資源仍回 401。請一併檢查未核可 CN、缺憑證與無效 CA 的拒絕路徑，並獨立重跑 offline-acceptance.sh。

<!-- review complete -->
