# Spec：判定規則

> 狀態：v1，已確認（2026-11-28）；核心測試全部已確認並實作
> 規則編號：標題後的〔R…〕；標 ★ 的是核心規則，每條底下列出**核心測試**（要經過確認才寫程式）。
> 後端規則的核心測試：R1–R4 在 `backend/tests/collector/`、R8 在 `backend/tests/modules/test_picks.py`（pytest）。
> 前端規則的核心測試放在 `frontend/tests/core/`，永久保留。
> 依據：`docs/requirements/dashboard.md`（BDD）、`docs/spec/data-model.md`（資料模型）。
> 這份文件定義「資料怎麼算出來」。標示 **【後端】** 的規則由後端執行（前端階段由假資料直接給出結果）；
> 標示 **【前端】** 的規則由前端執行。

---

## 1. 錯誤種類（kind）【後端】 〔R1〕★

每筆錯誤的 `kind` 依下列順序判定，第一條符合的就是結果：

| 順序 | 條件 | kind |
|---|---|---|
| 1 | 狀態碼 429 | `client` |
| 2 | log 有標示 `kind` | 照 log 標示 |
| 3 | 以上都不符合 | `system` |

- 第 1 條優先於 log 的標示：限流不是錯誤來源（BDD「平台的範圍」），不論 log 怎麼寫都歸為 `client`
- 第 3 條：沒有標示時一律當成 `system`，寧可多顯示，也不要把真正的問題藏起來（BDD「錯誤分類規則」）

| log | 判定結果 | 原因 |
|---|---|---|
| `status 504, kind: "system"` | `system` | 第 2 條 |
| `status 402, kind: "business"`（信用卡被拒） | `business` | 第 2 條 |
| `status 429, kind: "system"` | `client` | 第 1 條優先 |
| `status 500`，沒有 kind | `system` | 第 3 條 |
| `status 422`，沒有 kind | `system` | 第 3 條：服務之間的 422 通常代表呼叫端送錯資料，是呼叫端的 bug，所以算錯誤。使用者送錯資料時，log 要標示 `kind: "client"` |

**只有 `system` 與 `network` 會被當成錯誤**，兩者合稱「**系統錯誤**」（這份文件裡的「系統錯誤」都是這個意思）：形成錯誤來源、影響嚴重度、計入通知。
`business` 只做統計，篩選打開時顯示灰色泡泡；`client` 只做統計，不顯示泡泡。

**核心測試**（✅ 已有，`backend/tests/collector/`）
- 429 不論 log 怎麼寫，一律為 `client`
- 業務錯誤、用戶端錯誤不計入節點的 `errors`

---

## 2. 錯誤訊息的正規化【後端】 〔R2〕

同一種錯誤的訊息常常只差在數字或 ID。正規化之後，才能判斷是不是同一種錯誤。

| 原始內容 | 換成 | 範例 |
|---|---|---|
| 數字（含小數） | `<N>` | `DB timeout after 3021ms` → `DB timeout after <N>ms` |
| uuid、16 進位編號（8 碼以上） | `<ID>` | `order 8f2a41c7 not found` → `order <ID> not found` |
| 商品編號這類「英文字母-數字」 | `<ID>` | `stock not enough (sku=A-1029)` → `stock not enough (sku=<ID>)` |

順序：先換 uuid 與編號，再換數字，避免編號裡的數字先被換掉。

---

## 3. 錯誤來源與傳播路徑【後端】

以**一筆請求**為單位判斷：把同一個 `request_id` 的 span 依 `parentId` 排成一棵樹，再套用下列規則。

### 3.1 哪些 span 算「出錯」 〔R3.1〕★

`kind` 為 `system` 或 `network` 的 span 算出錯。業務錯誤、用戶端錯誤不算。

**核心測試**（✅ 已有，`backend/tests/collector/`）
- 業務錯誤（信用卡被拒）有發生的時間桶，charge 的 `errors` 仍為 0

### 3.2 錯誤來源 〔R3.2〕★

| 情況 | 錯誤來源 | location |
|---|---|---|
| 出錯的 span，它呼叫的下游 span 都沒有出錯（或沒有下游） | 這個節點 | `{ type: 'node', nodeId }` |
| 出錯的 span 錯誤代碼為呼叫失敗（`CALL_TIMEOUT`、`CONNECTION_REFUSED`），且被呼叫端沒有對應的 span，或被呼叫端的 span 沒有回應 | 這一次呼叫 | `{ type: 'call', callerId, calleeId }` |

**核心測試**（✅ 已有，`backend/tests/collector/`）
- 呼叫失敗的錯誤來源位置為 `call`，`propagationPath[0]` 是呼叫端
- 呼叫失敗時，被呼叫端（charge）的 `errors` 不包含這次失敗；請求追蹤裡沒有被呼叫端的 span

### 3.3 傳播路徑 〔R3.3〕★

從錯誤來源開始，沿著 `parentId` 往上：

- 上層 span **也出錯** → 加進路徑，繼續往上
- 上層 span **沒有出錯**（例如重試後成功、或改走其他方式） → 停止
- 上層 span 在這之後**又呼叫了別的下游，而且那個下游也出錯** → 停止。上層的失敗是後面那個下游造成的（依序呼叫時，最後一個出錯的下游才是上層失敗的原因）

  例：create_order 依序呼叫 order_db → reserve → charge。order_db 逾時被處理掉、繼續往下；之後 charge 失敗，create_order 才失敗。
  order_db 的路徑只有 `[order_db]`，charge 的路徑是 `[charge, create_order, checkout]`。

`propagationPath[0]` 是錯誤來源；呼叫失敗時 `[0]` 是呼叫端，被呼叫端不放進路徑（data-model 2.3）。

**核心測試**（✅ 已有，`backend/tests/collector/`）
- payments_db 逾時從 14:00 開始、13:55 為 0；入口（POST /checkout）的 `errors` 包含這些失敗
- order_db 逾時被處理掉、之後 charge 失敗時，order_db 的路徑只有 `[order_db]`，不會接到 create_order

### 3.4 範例（R3.1–R3.3 的例子，沒有獨立編號）

| 情況 | 判定 |
|---|---|
| payments_db 504 → charge 504 → create_order 500 → checkout 502 | 來源 payments_db，路徑 `[payments_db, charge, create_order, checkout]` |
| create_order 呼叫 charge 逾時，charge 沒有 span | 來源「create_order → charge」，路徑 `[create_order, checkout]` |
| order_db 逾時，create_order 重試後成功 | 來源 order_db，路徑 `[order_db]` |
| 信用卡被拒（business），charge 回 402 | 不是錯誤來源（3.1） |
| 某個服務**同時**呼叫兩個下游，兩個都失敗 | 兩個錯誤來源，各自一條路徑；這筆請求在兩個 ErrorGroup 各算 1 次（依序呼叫的流程中不會發生，見 3.6） |

### 3.5 錯誤的識別 〔R3.5〕★

ErrorGroup 的識別 = **location + 正規化後的訊息 + 傳播路徑經過的節點**（BDD「錯誤的識別」）。三者都相同的錯誤歸到同一個 ErrorGroup。

同一個錯誤來源往不同方向傳播時，會分成不同的 ErrorGroup：

| 請求 | location | 訊息 | 傳播路徑 | ErrorGroup |
|---|---|---|---|---|
| 從 reserve 呼叫時逾時 | inventory_db | `DB timeout <N>ms` | inventory_db → reserve → create_order → POST /checkout | A |
| 從 list_products 呼叫時逾時 | inventory_db | `DB timeout <N>ms` | inventory_db → list_products → GET /products | B |
| 從 reserve 呼叫時逾時，create_order 重試後成功 | inventory_db | `DB timeout <N>ms` | inventory_db → reserve | C |

A、B、C 的 location 相同，畫面上是同一個泡泡，泡泡數字 = A + B + C。

**核心測試**（✅ 已有，`backend/tests/collector/`）
- inventory_db 往兩個方向傳播的錯誤：location 與訊息相同、入口不同，是兩個 ErrorGroup

### 3.6 依序呼叫與同時呼叫 〔R3.6〕★

| 呼叫方式 | 前一個下游失敗時 | 一筆請求最多有幾個錯誤來源 |
|---|---|---|
| **依序**（一步一步呼叫） | 之後的呼叫**不會執行**，直接回傳錯誤 | 1 個 |
| **同時**（一起發出、等全部回來） | 其他呼叫照常執行 | 可能多個 |

範例（依序）：create_order 依序呼叫 order_db → reserve → charge。reserve 失敗時，charge 不會被呼叫，
所以請求追蹤裡不會出現 charge 的 span。redis 斷線時，請求在 verify_token 就失敗，不會走到 create_order。

結帳流程中的呼叫都是依序的。同時呼叫的情況由規則照常處理；「有幾個請求失敗」一律用節點的 `errors` 計算（3.7），不用 ErrorGroup 次數相加。

**核心測試**（✅ 已有，`backend/tests/collector/`）
- redis 斷線時，請求追蹤不會出現 create_order

### 3.7 節點的失敗請求數（errors） 〔R3.7〕★

每個時間桶，對每個節點數一次：

> 在這個節點回傳 `system` 或 `network` 錯誤的請求數。自己出錯、被下游拖累都算；同一個請求只算一次。

範例：商品頁同時呼叫庫存與價格，收到 100 個請求：

| 請求 | 數量 | 在商品頁的結果 | 計入商品頁的 errors |
|---|---|---|---|
| 只有庫存逾時 | 10 | 失敗 | 10 |
| 只有價格逾時 | 5 | 失敗 | 5 |
| 庫存和價格都逾時 | 5 | 失敗 | 5（每個請求只算一次） |
| 全部成功 | 80 | 成功 | 0 |
| **合計** | 100 | | **20** |

若改用 ErrorGroup 次數相加：庫存逾時 15 + 價格逾時 10 = 25，兩個都逾時的 5 個請求會被算兩次。

**核心測試**（✅ 已有，`backend/tests/collector/`）
- 每個節點、每個時間桶的 `errors` 都不超過 `requests`

---

## 4. 錯誤分類（category）【後端】 〔R4〕★

依錯誤來源判定，由上往下比對，第一條符合的就是分類（BDD「錯誤分類規則」）：

| 優先 | 條件 | category |
|---|---|---|
| 1 | 錯誤來源是資料庫節點 | `database` |
| 2 | 錯誤來源是快取節點 | `cache` |
| 3 | 錯誤來源是外部 API 節點 | `thirdParty` |
| 4 | 狀態碼 504，或錯誤代碼為呼叫逾時 | `timeout` |
| 5 | 狀態碼 500 | `codeError` |
| 6 | 以上都不符合 | `uncategorized` |

- 「錯誤來源是哪種節點」：location 為節點時看該節點的 `kind`；為呼叫時看**被呼叫端**的 `kind`
- 受影響節點沒有自己的分類，一律沿用錯誤來源的分類

| 錯誤 | 判定 | 原因 |
|---|---|---|
| payments_db 504 DB timeout | `database` | 第 1 條（也符合第 4 條，第 1 條優先） |
| create_order → charge 呼叫逾時 | `timeout` | charge 是 api，第 1–3 條不符合；第 4 條 |
| create_order 500 KeyError | `codeError` | 第 5 條 |
| charge 502 unexpected EOF | `uncategorized` | 都不符合 |

**核心測試**（✅ 已有，`backend/tests/collector/`）
- 每個錯誤類型的分類，都和依本章規則重新判斷的結果相同

---

## 5. 時間範圍與加總【前端】

### 5.1 時間範圍與長條 〔R5.1〕★

| 時間範圍 | 起點 | 終點 | 長條 |
|---|---|---|---|
| 最近 1 小時 | 現在 − 60 分鐘 | 現在 | 每 5 分鐘一根，共 12 根 |
| 最近 24 小時（預設） | 現在 − 24 小時 | 現在 | 每 1 小時一根，共 24～25 根（頭尾可能不滿 1 小時） |

- 時間範圍只有這兩個，都從「現在」往回算（滾動）。
- 「現在」= 最新一個時間桶的結束時間。實際時間 15:27 時，最新的時間桶是 15:20～15:25，所以「現在」是 15:25
- 1 小時的長條依本地時間的**整點**切；第一根與最後一根可能不滿 1 小時，照實際包含的時間桶計算
- 不滿 1 小時的長條，tooltip 顯示實際的時間與長度，例如「15:00～15:25（25 分鐘）」
- 點擊長條時，選取時段 = 該長條**實際**涵蓋的時間

```
現在 15:25 的「最近 24 小時」：昨天 15:25 ～ 今天 15:25

[昨天 15:25～16:00] [16:00～17:00] …… [14:00～15:00] [15:00～15:25]
 ↑ 35 分鐘                                          ↑ 25 分鐘
共 25 根；現在剛好是整點（例如 15:00）時，頭尾都是完整的 1 小時，共 24 根
```

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given 實際時間 15:27 → Then 「現在」是 15:25（最新一個時間桶的結束時間）
- Given 現在 15:00、最近 1 小時 → Then 12 根長條，14:00～14:55，每根 5 分鐘
- Given 現在 15:25、最近 1 小時 → Then 12 根長條，14:25～15:20，每根 5 分鐘
- Given 現在 15:00、最近 24 小時 → Then 24 根長條，每根都是完整的 1 小時，第一根是昨天 15:00～16:00
- Given 現在 15:25、最近 24 小時 → Then 25 根長條，第一根是昨天 15:25～16:00（35 分鐘），最後一根是 15:00～15:25（25 分鐘）
- When 現在 15:25、點擊最後一根 15:00 的長條 → Then 選取時段為 15:00～15:25（不是 15:00～16:00）
- When 點擊 14:00 的長條 → Then 選取時段為 14:00～15:00

### 5.2 加總方式 〔R5.2〕★

| 數值 | 算法 |
|---|---|
| 請求數、錯誤次數 | 範圍內各時間桶**相加** |
| 錯誤率 | 範圍內的錯誤次數總和 ÷ 請求數總和（**不是**把每個時間桶的錯誤率平均） |
| p95 | 範圍內各時間桶 `p95Ms` 的**最大值**（`null` 不列入） |

範例：payments_db 14:00–15:00 共 12 個時間桶，DB timeout 加總 377 次、請求加總 3,410，錯誤率 = 377 ÷ 3,410 = 11.1%。

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given 03:00 有 10 個請求、5 個錯誤；14:00 有 1,000 個請求、10 個錯誤 → Then 合計錯誤率 1.5%（不是平均的 25.5%）
- Given p95 為 30、`null`、3021 → Then 合計 p95 為 3021（`null` 不列入）
- Given 所有時間桶的 p95 都是 `null` → Then 合計 p95 為 `null`
- Given 請求數總和為 0 → Then 錯誤率為 0（不是 NaN）

### 5.3 沒有資料的時段 〔R5.3〕★

- 時間桶完全在 gap 內：不計入任何加總，也不當成 0
- 長條（或時段）和任何 gap 重疊：資料不完整，圖表以斜線標示（BDD Feature 5）

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given 18:00 的時間桶沒有資料、gap 為 18:00～18:05 → Then 18:00 的長條標示「沒有資料」，不是 0
- Given 時段 18:00～19:00，gap 18:00～18:03 → Then 資料不完整為是
- Given 時段 17:00～18:00，gap 18:00～18:03 → Then 資料不完整為否（gap 的結束時間不含）
- Given 只有 inventory 有 gap → Then 只標示 inventory 沒有資料

---

## 6. 泡泡【前端】

### 6.1 泡泡的位置與數字 〔R6.1〕★

- 每個**錯誤來源的位置**（節點，或呼叫）最多一個泡泡
- 泡泡的數字和顏色（6.2）看同一類錯誤：
  - 這個位置有系統錯誤時：數字 = 選取時段內所有 `system` + `network` ErrorGroup（符合篩選）的次數總和，業務錯誤不加進去
  - 沒有系統錯誤、只有業務錯誤時（打開「顯示業務錯誤」才顯示）：數字 = `business` ErrorGroup 的次數總和
- 數字超過 999 時縮寫：1,250 → `1.3k`

| 位置 | 系統錯誤 | 業務錯誤 | 顯示業務錯誤 | 泡泡 |
|---|---|---|---|---|
| charge | 12 | 52 | 關 | 12 |
| charge | 12 | 52 | 開 | 12 |
| reserve | 0 | 21 | 關 | 不顯示 |
| reserve | 0 | 21 | 開 | 21（灰色） |

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given inventory_db 有兩個 ErrorGroup（往兩個方向傳播）各 30、20 次 → Then 泡泡數字 50
- Given charge 有 unexpected EOF 12 次、信用卡被拒 52 次 → Then 泡泡數字 12（業務錯誤不計入）
- Given 同上，並打開「顯示業務錯誤」 → Then 泡泡數字仍為 12
- Given reserve 只有庫存不足 21 次，並打開「顯示業務錯誤」 → Then 泡泡數字 21；關閉時不顯示泡泡
- Given 篩選只勾「資料庫」 → Then 泡泡數字只計算資料庫類的錯誤；沒有符合的錯誤時不顯示泡泡
- Given create_order → charge 呼叫逾時 60 次 → Then 泡泡在連線上，數字 60；create_order、charge 節點的泡泡不包含這 60 次
- 數字縮寫：999 → `999`、1,000 → `1k`、1,250 → `1.3k`、12,500 → `12.5k`

### 6.2 嚴重度 〔R6.2〕★

| 條件 | 嚴重度 |
|---|---|
| 這個位置的錯誤率 ≥ 5% | 錯誤 |
| 這個位置有系統錯誤，錯誤率 < 5% | 警告 |
| 沒有系統錯誤，只有業務錯誤 | 業務（篩選打開「顯示業務錯誤」時才顯示） |
| 都沒有 | 不顯示泡泡 |

錯誤率的分母：位置為節點時，用該節點的請求數；位置為呼叫時，用**呼叫端**的請求數。p95 不影響嚴重度。

右側錯誤細節顯示的「請求次數」也使用同一個分母，並且與錯誤次數採用相同的選取時段。

| 位置 | 系統錯誤 | 請求數 | 錯誤率 | 嚴重度 |
|---|---|---|---|---|
| payments_db | 377 | 3,410 | 11.1% | 錯誤 |
| order_db | 3 | 3,240 | 0.09% | 警告 |
| charge（只有信用卡被拒） | 0 | 3,410 | 0% | 業務 |

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given 錯誤 377、請求 3,410（11.1%）→ Then 錯誤
- Given 錯誤率剛好 5% → Then 錯誤（等於門檻算錯誤）
- Given 錯誤率 4.9% → Then 警告
- Given 只有業務錯誤 → Then 業務
- Given 沒有任何錯誤 → Then 不顯示泡泡
- Given 位置是呼叫（create_order → charge）→ Then 分母用 create_order 的請求數

### 6.3 受影響節點 〔R6.3〕★

- 選取某個 ErrorGroup 時，受影響節點依錯誤來源的位置決定：

| 位置 | 錯誤來源 | 受影響節點 | 不標示 |
|---|---|---|---|
| 節點 | `propagationPath[0]`（紅色填滿） | `propagationPath[1..]` | — |
| 呼叫 | 這次呼叫（紅色虛線） | `propagationPath` 全部，從呼叫端開始 | 被呼叫端（沒有回應，不在路徑上） |

- 呼叫失敗時，`propagationPath[0]` 是呼叫端（data-model：呼叫端記錄了這次失敗）。呼叫端自己沒有出錯，是收不到回應才失敗，所以算受影響
- 路徑只有一個節點時（錯誤被呼叫端處理掉），位置為節點就沒有受影響節點
- 節點的失敗請求數 = 選取時段內該節點的 `errors` 加總（3.7）；節點本身的錯誤率 = `errors` 總和 ÷ `requests` 總和

範例：create_order 被 DB 逾時（377）與呼叫逾時（60）拖累，失敗請求數 437，錯誤率 437 ÷ 3,410 = 12.8%。

**核心測試**（✅ 已有，`frontend/tests/core/`）
- When 選取 payments_db 的 DB 逾時 → Then 受影響節點為 charge、create_order、POST /checkout（不含 payments_db 本身）
- When 選取 create_order → charge 的呼叫逾時 → Then 受影響節點為 create_order、POST /checkout；charge 不是受影響節點；沒有節點是錯誤來源
- When 選取 order_db 的 DB 逾時（路徑只有 order_db） → Then 沒有受影響節點
- Given create_order 選取時段內的 `errors` 加總為 437、`requests` 為 3,410 → Then 失敗請求數 437、錯誤率 12.8%

### 6.4 泡泡旁的「+N」 〔R6.4〕★

N = 最新一次收集結果中，這個位置的系統錯誤次數。只在選取時段包含最新一次收集的時段時顯示（BDD Feature 9）。

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given 選取時段包含最新一次收集，payments_db 這次有 40 次 → Then 顯示「+40」
- Given 選取時段不包含最新一次收集 → Then 不顯示「+N」
- Given 這次收集 payments_db 為 0 次 → Then 不顯示「+N」

### 6.5 影響的請求數 〔R6.5〕★

使用者真的看到錯誤的次數，也就是錯誤有傳到入口的次數（BDD 名詞「影響的請求數」）。

- 錯誤類型（ErrorGroup）：`propagationPath` 最後一個節點是入口（`parents` 為 `[]`）時 = 次數；否則為 0
- 錯誤來源（泡泡的位置）：它所有系統錯誤的 ErrorGroup（符合篩選）的影響的請求數加總；業務錯誤不計
- 排序：依影響的請求數由多到少；相同時依次數由多到少
- 用在：圖表 tooltip 的「影響的請求數最多的 3 個錯誤來源」與點擊異常時段時跳到的錯誤來源（F6）、CSV（F8）

| 錯誤類型 | 次數 | 路徑最後的節點 | 影響的請求數 |
|---|---|---|---|
| payments_db DB 逾時 | 377 | POST /checkout（入口） | 377 |
| create_order → charge 呼叫逾時 | 60 | POST /checkout（入口） | 60 |
| redis 錯誤（被 verify_token 處理掉） | 100 | redis | 0 |

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given payments_db 的 DB 逾時 377 次，路徑最後是 POST /checkout → Then 影響的請求數 377
- Given redis 的錯誤 100 次，路徑只有 redis → Then 影響的請求數 0
- Given inventory_db 有兩個錯誤類型，30 次傳到 POST /checkout、20 次傳到 GET /products → Then 這個錯誤來源的影響的請求數 50
- Given 錯誤來源 redis（次數 100、影響 0）與 create_order → charge（次數 60、影響 60）→ Then 排序時 create_order → charge 排在 redis 前面
- Given 兩個錯誤來源的影響的請求數相同 → Then 次數多的排在前面

---

## 7. 數字卡片、圖表與通知【前端】

### 7.1 數字卡片（依選取時段） 〔R7.1〕★

| 卡片 | 算法 |
|---|---|
| 系統錯誤 | 所有 ErrorGroup（`system` + `network`）次數總和 |
| 錯誤來源 | 有系統錯誤的位置數 |
| 影響的請求比例 | 入口節點的 `errors` 總和 ÷ 入口節點的 `requests` 總和 |
| 業務錯誤 | 所有 `business` ErrorGroup 次數總和 |

「入口節點」：`parents` 為 `[]` 的節點，即 POST /checkout、GET /products。
用 `errors` 而不是把 ErrorGroup 次數相加，是為了避免同一個請求被算兩次（3.7）。

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given 系統錯誤 399、信用卡被拒 6、限流 4 → Then 「系統錯誤」為 399，「業務錯誤」為 6（限流兩者都不計）
- Given inventory_db 有兩個 ErrorGroup → Then 「錯誤來源」只算 1 個
- Given 入口節點 `errors` 合計 20、`requests` 合計 100，ErrorGroup 次數相加為 25 → Then 「影響的請求比例」為 20%

### 7.2 圖表 〔R7.2〕★

- 每根長條的堆疊 = 系統錯誤次數、業務錯誤次數
- **錯誤率偏高的時段**（BDD Feature 6）：該長條的「影響的請求比例」≥ 5%，以錯誤色標示

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given 某個小時系統錯誤 300、業務錯誤 20 → Then 長條堆疊為 300 與 20
- Given 某個小時影響的請求比例為 5% → Then 以錯誤色標示；4.9% 時不標示

### 7.3 收集通知的摘要 〔R7.3〕★

建立 AppNotification 時，以 CollectionResult 的 `from`～`to` 計算：

| 欄位 | 算法 |
|---|---|
| errorCount | 系統錯誤次數總和 |
| sourceCount | 有系統錯誤的位置數 |
| severity | 各位置嚴重度中最高的（錯誤 > 警告）；沒有系統錯誤為 `none` |
| gapServices | `gaps` 涉及的服務；`service` 為 `null` 時填所有服務 |

**核心測試**（✅ 已有，`frontend/tests/core/`）
- Given 這次收集有 payments_db（錯誤）與 order_db（警告）→ Then errorCount 為兩者相加、sourceCount 為 2、severity 為 error
- Given 這次收集沒有系統錯誤、只有業務錯誤 → Then errorCount 為 0、severity 為 none
- Given gap 的 service 為 `null` → Then gapServices 為全部 5 個服務
- Given 收集結果為補收 → Then isBackfill 為是

---

## 8. 請求追蹤的挑選【後端】 〔R8〕★

範圍 = 選取時段內、屬於這個 ErrorGroup 的所有請求。

| 挑選方式 | 規則 | 同分時 |
|---|---|---|
| 代表性 `representative` | 耗時最接近中位數 | 取較晚發生的 |
| 最慢 `slowest` | 耗時最長 | 取較晚發生的 |
| 最快 `fastest` | 耗時最短 | 取較晚發生的 |

- 中位數：請求數為偶數時，取中間兩筆的平均
- 範圍內只有 1 筆時，三種挑選方式都是同一筆，畫面不顯示清單（BDD Feature 4）
- 瀑布圖預設顯示「代表性」的一筆；清單中點擊的請求，以 request_id 取得它的瀑布圖

**請求清單**（邊欄的最慢／最快 10 筆、匯出明細）：

| 清單 | 排序 | 同分時 | 筆數 |
|---|---|---|---|
| 最慢 | 耗時由長到短 | 較晚發生的在前 | 10 |
| 最快 | 耗時由短到長 | 較晚發生的在前 | 10 |
| 匯出明細 | 發生時間由早到晚 | — | 範圍內全部 |

- 每一筆的「結果」取錯誤來源那一段的狀態：例如「504 · 逾時」「503 · 拒絕」；呼叫失敗沒有狀態碼時只顯示原因

**核心測試**（✅ 已有，`backend/tests/modules/test_picks.py`、`test_api.py`）
- 最慢 ≥ 代表性 ≥ 最快
- 同一錯誤有兩種失敗方式時（約 3 秒逾時、約 0.2 秒被拒絕），最快的一筆是被拒絕的那種
- 範圍內只有 1 筆時，筆數為 1、最快 = 最慢
- 最慢清單依耗時由長到短、最快清單由短到長，各最多 10 筆；不足 10 筆時全部列出
- 同一錯誤有兩種失敗方式時，最快清單的第一筆結果為「503 · 拒絕」
- 匯出明細包含範圍內全部請求，依發生時間由早到晚
- 以清單中某一筆的 request_id 取得的瀑布圖，就是那一筆請求

---

## 9. 展示模式【後端＋前端】 〔R9〕★

- Demo 模式使用獨立的 SQLite 檔案；啟動時重建，不能刪除或修改正常模式的資料庫
- Demo 的「現在」由設定指定，不讀系統現在時間；啟動時產生它之前的固定 24 小時資料
- 相同的固定時間要得到相同的 span、錯誤群組與統計
- Demo 啟動後不執行真實時間排程；只有手動前進時才增加一個 5 分鐘時間桶
- 手動前進要走完整流程：產生 span／心跳 → Collector → SQLite → SSE
- Demo API 只在 Demo 模式可用；正常模式回傳 404，前端不顯示控制列

**核心測試**（✅ 已有，`backend/tests/modules/test_demo.py`、`frontend/tests/core/demoMode.test.ts`）
- Given 固定時間為台灣 2026/12/1 13:00 → Then 啟動後資料範圍結束於 13:00
- Given 相同固定時間重建兩次 → Then span、錯誤群組與統計結果相同
- Given Demo 已啟動且沒有操作 → Then 不會因現實時間經過而新增時間桶
- Given Demo 現在為 13:00 → When 手動前進 → Then 寫入並收集 13:00–13:05，現在變為 13:05
- Given SSE 已連線 → When 手動前進 → Then 推送新的 CollectionResult
- Given Demo 模式關閉 → Then Demo API 回傳 404，正常排程與資料庫選擇不變
- Given 前端連到 Demo API → Then 顯示 Demo 時間與前進按鈕；正常模式不顯示

---

## 10. 待討論

目前沒有待討論的事項。
