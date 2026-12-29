# task-007 實作測試報告（第二輪）

Implementer opus · run 0072 · 核可 plan v2 · 接手 HEAD `dacfe221ecce3f9996a581902f7500ffe5462f0c`

**結論：驗收項 3 的失敗是稽核腳本的預期錯誤，不是產品權限問題；已修正，離線回歸通過。修正後的實機 `rbac`，以及 `tenants`、`gateway`、`browser`、`catalog` 尚未執行，目前不能視為通過。**

## 問題與根因

使用者在 kind 上執行 `run.sh rbac`，得到：

```text
FAIL platform-system/platform-suite-preflight: may get configmaps/extension-apiserver-authentication in kube-system: the cluster says no
```

- preflight 是 `pre-install` hook。安裝成功後，Helm 依 `hook-succeeded` 刪除它的 ServiceAccount、Role 與 RoleBinding，所以叢集回答 no 才是正確結果。使用者的判斷是對的。
- `rbac.py live` 直接沿用 chart 的矩陣，仍要求這個帳號「可以讀取」。
- 離線測試沒有抓到，是因為模擬的 API server 把 hook 物件也當成安裝後仍存在的物件。

## 逐條處理退回意見

| 要求 | 處理 |
| --- | --- |
| `rbac.py` 區分 static 與 live | 新增 `live_rows()`：安裝後 preflight 的每一列都預期「不可」；static 維持「可以讀取」。題目仍共用同一份矩陣 |
| `rbac_live_test.py` 濾除 pre-install hook | 模擬叢集改為排除帶有 `helm.sh/hook` 的物件 |
| 驗證殘留 hook RBAC 會觸發 FAIL | 新增情境：把 hook 物件放回模擬叢集，必須 exit 1，且只有「preflight may not get…」這一項 FAIL |

`tests/e2e/README.md` 的 `rbac` 說明同步補上這項檢查。chart 沒有修改。

**確認新測試真的能抓到這個錯誤**：在暫存副本把 `live()` 改回舊矩陣後執行新測試，exit 1，並出現與使用者實機相同的 FAIL 訊息。

另外以閱讀程式碼的方式檢查其他 `live/*.mjs`，沒有發現依賴已刪除 hook 物件的地方；`install.mjs` 原本就檢查這些物件已移除。

## 測試結果

| 指令 | Exit code | 實際結果 |
| --- | ---: | --- |
| `bash tests/e2e/run.sh offline` | 0 | 234 個 PASS、0 個 FAIL，六部分皆 exit 0 |
| `python3 -B tests/e2e/rbac.py static` | 0 | preflight 仍為 `may get`，0 failed |
| `helm lint deploy/helm/platform-suite` | 0 | 通過 |
| `python3 -B crates/platform-apiserver/scripts/check-chart.py` | 0 | 通過 |
| `python3 -B crates/platform-controller/scripts/check-chart.py` | 0 | 通過 |
| `cargo test --offline --locked --workspace` | 0 | 69 passed |
| `npm --prefix web test` | 0 | 23 項通過 |
| `git diff --check` | 0 | 通過 |

PASS 數與前一輪相同，因為新情境併入 `live audit` 那一列；該列以真實 kubectl 提出 159 個問題。

## 實機狀態

| 指令 | 狀態 |
| --- | --- |
| `install` | 使用者已通過（驗收項 2，見第一輪 Owner 驗收紀錄）；前一輪的 preflight 連線修正因此得到實機確認 |
| `rbac` | 使用者執行時有上述一項 FAIL；修正後未執行 |
| `tenants`、`gateway`、`browser`、`catalog` | 未執行 |

本執行環境存取 Docker socket 為 permission denied，實機項目需由使用者執行。這次只改測試腳本，**現有叢集可以沿用**，不需重建或重新安裝，從 `bash tests/e2e/run.sh rbac` 繼續即可。
