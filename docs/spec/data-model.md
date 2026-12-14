# Spec：資料模型

> 狀態：v1，已確認（2026-11-28）
> 依據：`docs/requirements/dashboard.md`（BDD）。這份文件定義「資料長什麼樣子」。
> 判定與計算規則見 `docs/rules/rules.md`；假資料劇本見 `docs/mock/mock-scenario.md`。
> 前端、後端、假資料都照這三份文件實作。

---

## 0. 共通規則

| 項目 | 規則 | 範例 |
|---|---|---|
| 欄位命名 | 前端（TypeScript）用 camelCase；後端（Python）用 snake_case，由 FastAPI 的欄位別名轉換 | `errorGroupId` ↔ `error_group_id` |
| id | 一律 uuid（v4 格式）。假資料使用**固定的 uuid**，並在程式中以好讀的常數名稱引用（對照表見 1.4） | `"5b9e0c1a-0008-4000-8000-000000000008"` |
| 時間 | 一律 ISO 8601、UTC（結尾 `Z`）；前端顯示時轉成使用者本地時間 | `"2026-11-27T06:10:00Z"`（台灣時間 14:10） |
| 時間桶 | 固定 5 分鐘，以 UTC 對齊整 5 分鐘（:00、:05、:10…） | `start: "2026-11-27T06:10:00Z"` 代表 06:10:00–06:14:59 |
| 空值 | 沒有值時用 `null`，不省略欄位；陣列沒有內容時用 `[]` | `statusCode: null` |

> 以下範例的時間皆為 UTC。台灣時間 = UTC + 8 小時，例如 `06:10Z` = 台灣 14:10。

### 資料的三種類型

```
結構（不隨時間變，載入一次）
├── ServiceInfo     服務
└── ServiceNode     節點（以 parents 記錄被誰呼叫）

錯誤類型（不隨時間變，載入一次）
└── ErrorGroup      錯誤來源的一種錯誤（泡泡彈窗裡的一列）

時間序列（每 5 分鐘一桶，會一直增加）
├── NodeMetricBucket    節點 × 時間桶 → 請求數、p95
├── ErrorCountBucket    錯誤類型 × 時間桶 → 次數
└── DataGap             沒有資料的時段（不是 0）
    ├── MetricsDataset      打開畫面時載入的一整段歷史
    └── CollectionResult    之後每次收集推送的資料（格式同上，多了收集時間與是否補收）

細節（點開錯誤時才取得）
├── TraceSummary    請求追蹤的統計摘要
├── RequestTrace    挑出的一筆請求（含 TraceSpan）
└── LogEntry        最近的 log

前端狀態（不從後端取得）
└── AppNotification 通知
```

---

## 1. 結構

### 1.1 ServiceInfo：服務

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| name | string | ✓ | 服務名稱，同時作為識別（全系統唯一） |
| description | string | ✓ | 服務說明，顯示在側邊欄 |

```json
{
  "name": "payment",
  "description": "付款與金流串接"
}
```

### 1.2 ServiceNode：節點

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | uuid | ✓ | 節點 id |
| parents | uuid[] | ✓ | 呼叫這個節點的節點 id；入口節點為 `[]`。一個節點可以被多個節點呼叫 |
| label | string | ✓ | 顯示名稱 |
| service | string | ✓ | 所屬服務的 `name` |
| kind | `'api' \| 'database' \| 'cache' \| 'external'` | ✓ | 節點種類，錯誤分類規則會用到 |

```json
{
  "id": "5b9e0c1a-0008-4000-8000-000000000008",
  "parents": ["5b9e0c1a-0007-4000-8000-000000000007"],
  "label": "payments_db",
  "service": "payment",
  "kind": "database"
}
```

被兩個節點呼叫的例子（inventory_db 同時被 reserve 與 list_products 呼叫）：

```json
{
  "id": "5b9e0c1a-0012-4000-8000-000000000012",
  "parents": [
    "5b9e0c1a-0011-4000-8000-000000000011",
    "5b9e0c1a-0010-4000-8000-000000000010"
  ],
  "label": "inventory_db",
  "service": "inventory",
  "kind": "database"
}
```

> 連線（拓撲圖上的線）不另外存：每個節點的每個 parent 就是一條「parent → 節點」的連線。

**節點之間的關係是有向無環圖（DAG），不是樹**：

- 一個節點可以有多個 parent（例如共用的資料庫），也可以有多個入口節點（`parents` 為 `[]`）
- **不允許循環**：沿著 `parents` 往上走，不可以回到自己（例如 A 呼叫 B、B 又呼叫 A）
- 畫面上由上往下分層顯示（dagre 排版），看起來像樹，但資料結構是 DAG
- 一筆請求實際走過的路（請求追蹤）一定是一棵樹：每個 span 只有一個 parent

### 1.3 Topology：整個結構

| 欄位 | 型別 | 說明 |
|---|---|---|
| services | ServiceInfo[] | 所有服務 |
| nodes | ServiceNode[] | 所有節點 |

```json
{
  "services": [
    { "name": "gateway", "description": "對外入口，轉發請求到各服務" },
    { "name": "payment", "description": "付款與金流串接" }
  ],
  "nodes": [
    {
      "id": "5b9e0c1a-0001-4000-8000-000000000001",
      "parents": [],
      "label": "POST /checkout",
      "service": "gateway",
      "kind": "api"
    },
    {
      "id": "5b9e0c1a-0007-4000-8000-000000000007",
      "parents": ["5b9e0c1a-0005-4000-8000-000000000005"],
      "label": "charge",
      "service": "payment",
      "kind": "api"
    }
  ]
}
```

（範例只列出部分服務與節點）

### 1.4 假資料的節點 id 對照

| 常數名稱 | 節點 | 服務 | kind | parents | id |
|---|---|---|---|---|---|
| `NODE.checkout` | POST /checkout | gateway | api | — | `5b9e0c1a-0001-4000-8000-000000000001` |
| `NODE.products` | GET /products | gateway | api | — | `5b9e0c1a-0002-4000-8000-000000000002` |
| `NODE.verifyToken` | verify_token | auth | api | checkout | `5b9e0c1a-0003-4000-8000-000000000003` |
| `NODE.redis` | redis | auth | cache | verifyToken | `5b9e0c1a-0004-4000-8000-000000000004` |
| `NODE.createOrder` | create_order | order | api | checkout | `5b9e0c1a-0005-4000-8000-000000000005` |
| `NODE.orderDb` | order_db | order | database | createOrder | `5b9e0c1a-0006-4000-8000-000000000006` |
| `NODE.charge` | charge | payment | api | createOrder | `5b9e0c1a-0007-4000-8000-000000000007` |
| `NODE.paymentsDb` | payments_db | payment | database | charge | `5b9e0c1a-0008-4000-8000-000000000008` |
| `NODE.paymentProvider` | 金流 API | payment | external | charge | `5b9e0c1a-0009-4000-8000-000000000009` |
| `NODE.listProducts` | list_products | inventory | api | products | `5b9e0c1a-0010-4000-8000-000000000010` |
| `NODE.reserve` | reserve | inventory | api | createOrder | `5b9e0c1a-0011-4000-8000-000000000011` |
| `NODE.inventoryDb` | inventory_db | inventory | database | reserve、listProducts | `5b9e0c1a-0012-4000-8000-000000000012` |

> 以下範例為了好讀，說明文字會用常數名稱（例如 `NODE.paymentsDb`），JSON 裡一律是 uuid。

---

## 2. 錯誤類型

### 2.1 ErrorGroup

**一個 ErrorGroup = 一個錯誤來源上的一種錯誤** = 泡泡彈窗裡的一列。
一個泡泡（錯誤來源的位置）可以有多個 ErrorGroup。受影響節點**沒有**自己的 ErrorGroup，
它們的資訊記錄在錯誤來源的 `propagationPath` 裡。

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | uuid | ✓ | 錯誤類型 id |
| location | ErrorLocation | ✓ | 錯誤來源的位置：節點，或一次呼叫（連線） |
| message | string | ✓ | 正規化後的錯誤訊息，數字換成 `<N>`、ID 換成 `<ID>` |
| errorCode | string | ✓ | 錯誤代碼 |
| statusCode | number \| null | ✓ | HTTP 狀態碼；呼叫失敗、沒有收到回應時為 `null` |
| kind | `'system' \| 'network' \| 'business' \| 'client'` | ✓ | 錯誤種類：服務錯誤、呼叫失敗、業務錯誤、用戶端錯誤。`system` 與 `network` 合稱「系統錯誤」 |
| category | `'database' \| 'cache' \| 'thirdParty' \| 'timeout' \| 'codeError' \| 'uncategorized'` | ✓ | 錯誤分類（規則見 `rules.md`） |
| propagationPath | PropagationStep[] | ✓ | 傳播路徑，依序列出實際回報錯誤的節點，直到入口；沒有往上傳時只有一個元素。位置為節點時 `[0]` 是錯誤來源；位置為呼叫時 `[0]` 是呼叫端，算受影響（rules R6.3） |

**錯誤的識別** = `location` + `message` + `propagationPath` 經過的節點，三者都相同才算同一個 ErrorGroup。
同一個錯誤來源往不同方向傳播時（例如共用的 inventory_db 被 reserve 與 list_products 呼叫），會分成不同的 ErrorGroup；
它們的 location 相同，所以畫面上仍是同一個泡泡，泡泡數字為兩者相加。

### 2.2 ErrorLocation：錯誤來源的位置

| 型別 | 欄位 | 說明 | 泡泡顯示在 |
|---|---|---|---|
| 節點 | `{ type: 'node', nodeId }` | 節點自己出錯 | 節點右上角 |
| 呼叫 | `{ type: 'call', callerId, calleeId }` | 呼叫端呼叫被呼叫端時失敗（逾時、連不上），被呼叫端沒有回應 | `callerId → calleeId` 連線的中間 |

```json
{ "type": "node", "nodeId": "5b9e0c1a-0008-4000-8000-000000000008" }
```

```json
{
  "type": "call",
  "callerId": "5b9e0c1a-0005-4000-8000-000000000005",
  "calleeId": "5b9e0c1a-0007-4000-8000-000000000007"
}
```

### 2.3 PropagationStep：傳播路徑的一步

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| nodeId | uuid | ✓ | 節點 id |
| statusCode | number \| null | ✓ | 這個節點回傳的狀態碼 |
| message | string | ✓ | 這個節點記錄的錯誤訊息（正規化後） |

規則：
- `location.type = 'node'` 時，`propagationPath[0].nodeId` = `location.nodeId`
- `location.type = 'call'` 時，`propagationPath[0].nodeId` = `location.callerId`（呼叫端記錄了這次失敗）
- `propagationPath` 只包含**實際回報錯誤的節點**。呼叫失敗時，被呼叫端（`calleeId`）沒有回應、也沒有留下紀錄，
  所以不放進路徑；畫面上以「呼叫端 → 被呼叫端」的紅色虛線表示問題出在這次呼叫

### 2.4 範例

**節點錯誤，往上傳到入口**（payments_db 的 DB 逾時）：

```json
{
  "id": "e7a1d2c3-0001-4000-8000-000000000101",
  "location": { "type": "node", "nodeId": "5b9e0c1a-0008-4000-8000-000000000008" },
  "message": "DB timeout <N>ms",
  "errorCode": "DB_TIMEOUT",
  "statusCode": 504,
  "kind": "system",
  "category": "database",
  "propagationPath": [
    { "nodeId": "5b9e0c1a-0008-4000-8000-000000000008", "statusCode": 504, "message": "DB timeout <N>ms" },
    { "nodeId": "5b9e0c1a-0007-4000-8000-000000000007", "statusCode": 504, "message": "payments_db returned <N>" },
    { "nodeId": "5b9e0c1a-0005-4000-8000-000000000005", "statusCode": 500, "message": "payment returned <N>" },
    { "nodeId": "5b9e0c1a-0001-4000-8000-000000000001", "statusCode": 502, "message": "upstream order responded <N>" }
  ]
}
```

畫面上：泡泡在 `payments_db`；點開後 `charge`、`create_order`、`POST /checkout` 標示為受影響。

**呼叫失敗**（create_order 呼叫 charge 逾時，charge 沒有回應）：

```json
{
  "id": "e7a1d2c3-0002-4000-8000-000000000102",
  "location": {
    "type": "call",
    "callerId": "5b9e0c1a-0005-4000-8000-000000000005",
    "calleeId": "5b9e0c1a-0007-4000-8000-000000000007"
  },
  "message": "call payment timed out after <N>ms",
  "errorCode": "CALL_TIMEOUT",
  "statusCode": null,
  "kind": "network",
  "category": "timeout",
  "propagationPath": [
    { "nodeId": "5b9e0c1a-0005-4000-8000-000000000005", "statusCode": 504, "message": "call payment timed out after <N>ms" },
    { "nodeId": "5b9e0c1a-0001-4000-8000-000000000001", "statusCode": 502, "message": "upstream order responded <N>" }
  ]
}
```

畫面上：泡泡在 `create_order → charge` 連線的中間；點開後連線以紅色虛線顯示，`create_order`、`POST /checkout` 標示為受影響，`charge` 變淡（沒有回應，不在路徑上）。

**沒有往上傳的錯誤**（信用卡被拒，業務錯誤）：

```json
{
  "id": "e7a1d2c3-0003-4000-8000-000000000103",
  "location": { "type": "node", "nodeId": "5b9e0c1a-0007-4000-8000-000000000007" },
  "message": "card declined by issuer (code <N>)",
  "errorCode": "CARD_DECLINED",
  "statusCode": 402,
  "kind": "business",
  "category": "uncategorized",
  "propagationPath": [
    { "nodeId": "5b9e0c1a-0007-4000-8000-000000000007", "statusCode": 402, "message": "card declined by issuer (code <N>)" }
  ]
}
```

畫面上：預設不顯示泡泡；篩選打開「顯示業務錯誤」後，`charge` 顯示灰色泡泡。

---

## 3. 時間序列

### 3.1 NodeMetricBucket：節點在一個時間桶的數據

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| nodeId | uuid | ✓ | 節點 id |
| start | string | ✓ | 時間桶的開始時間 |
| requests | number | ✓ | 請求數 |
| errors | number | ✓ | 在這個節點**回傳系統錯誤**的請求數（見下方定義） |
| p95Ms | number \| null | ✓ | p95 延遲（毫秒）；請求數為 0 時為 `null` |

**errors 的定義**：這個時間桶內，在這個節點回傳 `system` 或 `network` 錯誤的請求數。
自己出錯、被下游拖累都算；業務錯誤與用戶端錯誤不算；**同一個請求只算一次**，即使它同時遇到多個錯誤。

```json
{
  "nodeId": "5b9e0c1a-0008-4000-8000-000000000008",
  "start": "2026-11-27T06:10:00Z",
  "requests": 285,
  "errors": 88,
  "p95Ms": 3021
}
```

為什麼需要 errors：一個請求同時遇到兩個錯誤時（例如同時呼叫的兩個下游都逾時），
它會同時算進兩個 ErrorGroup。若用 ErrorGroup 的次數相加來算「有幾個請求失敗」，這個請求會被算兩次。
errors 由後端直接數，同一個請求只算一次，不會重複：

```
商品頁收到 100 個請求：只有庫存逾時 10、只有價格逾時 5、兩個都逾時 5
ErrorGroup 次數相加：15 + 10 = 25 → 25%   ✗（兩個都逾時的 5 個請求被算兩次）
商品頁的 errors：     20          → 20%   ✓
```

沒有流量的時間桶：

```json
{
  "nodeId": "5b9e0c1a-0010-4000-8000-000000000010",
  "start": "2026-11-26T19:00:00Z",
  "requests": 0,
  "errors": 0,
  "p95Ms": null
}
```

> 每個節點的每個時間桶都有一筆，請求數為 0 也要有（用來判斷「無流量」）。
> 唯一的例外是整個時間桶都在 DataGap 內（沒有資料），見 3.4。

### 3.2 ErrorCountBucket：錯誤類型在一個時間桶的次數

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| errorGroupId | uuid | ✓ | 錯誤類型 id |
| start | string | ✓ | 時間桶的開始時間 |
| count | number | ✓ | 次數，一定 > 0 |

```json
{
  "errorGroupId": "e7a1d2c3-0001-4000-8000-000000000101",
  "start": "2026-11-27T06:10:00Z",
  "count": 88
}
```

> **只列出 count > 0 的時間桶**；沒有出現的時間桶代表 0。

### 3.3 MetricsDataset：打開畫面時載入的一整段歷史

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| bucketMinutes | number | ✓ | 時間桶長度，固定為 `5` |
| from | string | ✓ | 第一個時間桶的開始時間 |
| to | string | ✓ | 最後一個時間桶的結束時間 |
| nodeMetrics | NodeMetricBucket[] | ✓ | 所有節點、所有時間桶 |
| errorCounts | ErrorCountBucket[] | ✓ | 所有錯誤類型、count > 0 的時間桶 |
| gaps | DataGap[] | ✓ | 沒有資料的時段（見 3.4）；沒有時為 `[]` |

```json
{
  "bucketMinutes": 5,
  "from": "2026-11-26T07:00:00Z",
  "to": "2026-11-27T07:00:00Z",
  "nodeMetrics": [
    { "nodeId": "5b9e0c1a-0008-4000-8000-000000000008", "start": "2026-11-27T06:10:00Z", "requests": 285, "errors": 88, "p95Ms": 3021 },
    { "nodeId": "5b9e0c1a-0008-4000-8000-000000000008", "start": "2026-11-27T06:15:00Z", "requests": 291, "errors": 90, "p95Ms": 2988 }
  ],
  "errorCounts": [
    { "errorGroupId": "e7a1d2c3-0001-4000-8000-000000000101", "start": "2026-11-27T06:10:00Z", "count": 88 },
    { "errorGroupId": "e7a1d2c3-0001-4000-8000-000000000101", "start": "2026-11-27T06:15:00Z", "count": 90 }
  ],
  "gaps": []
}
```

（範例只列出部分時間桶。最近 24 小時共 288 個時間桶，`nodeMetrics` 有 12 × 288 = 3,456 筆）

### 3.4 DataGap：沒有資料的時段

「沒有資料」和「0」不同：0 代表確定沒有錯誤；沒有資料代表監控系統自己沒收到，不知道發生了什麼。

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| from | string | ✓ | 開始時間（不一定對齊時間桶） |
| to | string | ✓ | 結束時間（不含） |
| service | string \| null | ✓ | 沒有資料的服務；`null` 代表所有服務 |
| reason | `'collector_offline' \| 'source_offline'` | ✓ | 原因：收集程式斷線、某個服務（來源）斷線 |

收集程式斷線，所有服務都沒有資料：

```json
{
  "from": "2026-11-27T10:00:00Z",
  "to": "2026-11-27T10:03:00Z",
  "service": null,
  "reason": "collector_offline"
}
```

只有 inventory 服務沒有資料：

```json
{
  "from": "2026-11-27T10:00:00Z",
  "to": "2026-11-27T10:03:00Z",
  "service": "inventory",
  "reason": "source_offline"
}
```

規則：
- **整個時間桶都在 gap 內**：該時間桶沒有 NodeMetricBucket 與 ErrorCountBucket。前端看到「沒有 NodeMetricBucket + 有 gap」時顯示「沒有資料」，不當成 `requests: 0`
- **時間桶只有一部分在 gap 內**：時間桶照常記錄收到的部分，前端依 gap 標示「資料不完整」
- 「無流量」（`requests: 0`）與「沒有資料」的差別：無流量時來源有心跳、只是沒有請求；沒有資料時連心跳都沒有

---

## 4. 收集結果

### 4.1 CollectionResult：每次收集推送的資料

demo 每 5 分鐘收集一次，每次涵蓋剛結束的 1 個時間桶；真實環境可依需求調整收集間隔（例如 30–60 分鐘），這時一次會涵蓋多個時間桶。一次收集涵蓋「上一次收集」到「這一次收集」之間的所有時間桶，
所以格式和 MetricsDataset 相同，只多了 `collectedAt` 與 `isBackfill`。

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| collectedAt | string | ✓ | 收集完成的時間 |
| isBackfill | boolean | ✓ | 是否為補收：`true` 代表這是之前漏收、現在才補上的時段 |
| bucketMinutes | number | ✓ | 時間桶長度，固定為 `5` |
| from | string | ✓ | 這次涵蓋的第一個時間桶開始時間 |
| to | string | ✓ | 這次涵蓋的最後一個時間桶結束時間 |
| nodeMetrics | NodeMetricBucket[] | ✓ | 這段時間所有節點、所有時間桶的數據 |
| errorCounts | ErrorCountBucket[] | ✓ | 這段時間的錯誤次數（count > 0） |
| gaps | DataGap[] | ✓ | 這段時間內沒有資料的時段；沒有時為 `[]` |

一般的收集（台灣時間 14:15 收集，涵蓋 14:10–14:15 的 1 個時間桶，DB 逾時與呼叫逾時同時發生；數字取自假資料）：

```json
{
  "collectedAt": "2026-11-27T06:15:08Z",
  "isBackfill": false,
  "bucketMinutes": 5,
  "from": "2026-11-27T06:10:00Z",
  "to": "2026-11-27T06:15:00Z",
  "nodeMetrics": [
    { "nodeId": "5b9e0c1a-0008-4000-8000-000000000008", "start": "2026-11-27T06:10:00Z", "requests": 284, "errors": 84, "p95Ms": 3122 }
  ],
  "errorCounts": [
    { "errorGroupId": "e7a1d2c3-0001-4000-8000-000000000101", "start": "2026-11-27T06:10:00Z", "count": 84 },
    { "errorGroupId": "e7a1d2c3-0002-4000-8000-000000000102", "start": "2026-11-27T06:10:00Z", "count": 10 },
    { "errorGroupId": "e7a1d2c3-0003-4000-8000-000000000103", "start": "2026-11-27T06:10:00Z", "count": 3 }
  ],
  "gaps": []
}
```

（範例只列出部分節點；demo 每次收集涵蓋 1 個時間桶，補收時才會涵蓋多個）

補收的收集：收集程式台灣時間 18:00 斷線、18:09 恢復，補收 18:00 的時間桶。
`from` 比最新的資料還早，`collectedAt` 是補收完成的時間；18:00–18:03 的 log 補不回來，所以仍帶有一段 gap：

```json
{
  "collectedAt": "2026-11-27T10:10:08Z",
  "isBackfill": true,
  "bucketMinutes": 5,
  "from": "2026-11-27T10:00:00Z",
  "to": "2026-11-27T10:05:00Z",
  "nodeMetrics": [
    { "nodeId": "5b9e0c1a-0008-4000-8000-000000000008", "start": "2026-11-27T10:00:00Z", "requests": 120, "errors": 0, "p95Ms": 30 }
  ],
  "errorCounts": [],
  "gaps": [
    { "from": "2026-11-27T10:00:00Z", "to": "2026-11-27T10:03:00Z", "service": null, "reason": "collector_offline" }
  ]
}
```

### 4.2 MetricsDataset 與 CollectionResult 的關係

```
1. 打開儀表板   → 取得 MetricsDataset（最近 24 小時）；這時不產生通知
2. 每次收集     → 收到 CollectionResult
                 → 依下方「時間桶的合併規則」併入 MetricsDataset
                 → 新增一則 AppNotification（見 6.1）
```

### 4.3 時間桶的合併規則

收到 CollectionResult 時，**以時間桶為單位整個取代**，不是相加。對 `from`～`to` 之間的每一個時間桶：

1. 刪除 MetricsDataset 中 `start` 為該時間桶的所有 NodeMetricBucket 與 ErrorCountBucket
2. 加入 CollectionResult 中該時間桶的 `nodeMetrics` 與 `errorCounts`

gaps 也一樣：先刪除和 `from`～`to` 重疊的 gaps，再加入 CollectionResult 的 `gaps`。

為什麼要整個取代：
- ErrorCountBucket 只記錄 count > 0。補收後某個錯誤可能變成 0（不再出現），只更新收到的那幾筆會留下舊資料
- 同一個時間桶收到兩次時（例如補收），相加會讓次數變成兩倍

```
原本：  18:00 桶 → 沒有資料（gap 18:00–18:05）
補收：  18:00 桶 → requests 120，gap 縮小為 18:00–18:03
合併後：18:00 桶 → requests 120，gap 18:00–18:03
```

---

## 5. 細節（點開錯誤時才取得）

### 5.1 TraceSummary：請求追蹤的統計摘要

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| errorGroupId | uuid | ✓ | 錯誤類型 id |
| from / to | string | ✓ | 統計的時間範圍（= 選取時段） |
| count | number | ✓ | 範圍內的請求數 |
| medianMs | number | ✓ | 耗時中位數 |
| minMs | number | ✓ | 最快（整筆請求的總耗時；medianMs、maxMs 同） |
| maxMs | number | ✓ | 最慢 |

```json
{
  "errorGroupId": "e7a1d2c3-0001-4000-8000-000000000101",
  "from": "2026-11-27T06:00:00Z",
  "to": "2026-11-27T07:00:00Z",
  "count": 377,
  "medianMs": 3012,
  "minMs": 205,
  "maxMs": 3188
}
```

畫面上顯示為「377 筆 · 耗時中位數 3.0s · 最快 0.2s · 最慢 3.2s」。

### 5.2 RequestTrace：挑出的一筆請求

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| requestId | string | ✓ | 請求 id |
| errorGroupId | uuid | ✓ | 錯誤類型 id |
| pick | `'representative' \| 'slowest' \| 'fastest'` \| null | ✓ | 用哪種方式挑出來的：代表性（耗時最接近中位數）、最慢、最快；從請求清單以 request_id 取得時為 `null` |
| occurredAt | string | ✓ | 發生時間 |
| totalMs | number | ✓ | 總耗時 |
| spans | TraceSpan[] | ✓ | 每一段呼叫，依開始時間排序 |

### 5.3 TraceSpan：一段呼叫

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | string | ✓ | span id（在這筆 trace 內唯一） |
| parentId | string \| null | ✓ | 呼叫它的 span；入口為 `null` |
| nodeId | uuid | ✓ | 節點 id |
| startMs | number | ✓ | 相對於 trace 開始的時間（毫秒） |
| durationMs | number | ✓ | 耗時（毫秒） |
| statusCode | number \| null | ✓ | 狀態碼；沒有回應時為 `null`（例如呼叫失敗時的被呼叫端）。有回應的錯誤一定有狀態碼：逾時為 504，被拒絕（例如連線池滿了）為 503 |
| errorCode | string \| null | ✓ | 錯誤代碼；成功時為 `null`。畫面在狀態碼旁用它顯示原因，例如「504 · 逾時」、「503 · 拒絕」；`statusCode` 為 `null` 時只顯示原因 |
| isError | boolean | ✓ | 是否出錯 |
| isOrigin | boolean | ✓ | 是否為錯誤來源 |

```json
{
  "requestId": "8f2a41c7",
  "errorGroupId": "e7a1d2c3-0001-4000-8000-000000000101",
  "pick": "representative",
  "occurredAt": "2026-11-27T06:12:31Z",
  "totalMs": 3120,
  "spans": [
    { "id": "s1", "parentId": null, "nodeId": "5b9e0c1a-0001-4000-8000-000000000001", "startMs": 0,  "durationMs": 3120, "statusCode": 502,  "errorCode": "DOWNSTREAM_FAILED", "isError": true,  "isOrigin": false },
    { "id": "s2", "parentId": "s1", "nodeId": "5b9e0c1a-0003-4000-8000-000000000003", "startMs": 4,  "durationMs": 15,   "statusCode": 200,  "errorCode": null,                "isError": false, "isOrigin": false },
    { "id": "s3", "parentId": "s1", "nodeId": "5b9e0c1a-0005-4000-8000-000000000005", "startMs": 22, "durationMs": 3094, "statusCode": 500,  "errorCode": "DOWNSTREAM_FAILED", "isError": true,  "isOrigin": false },
    { "id": "s4", "parentId": "s3", "nodeId": "5b9e0c1a-0011-4000-8000-000000000011", "startMs": 26, "durationMs": 40,   "statusCode": 200,  "errorCode": null,                "isError": false, "isOrigin": false },
    { "id": "s5", "parentId": "s3", "nodeId": "5b9e0c1a-0007-4000-8000-000000000007", "startMs": 70, "durationMs": 3040, "statusCode": 504,  "errorCode": "DOWNSTREAM_FAILED", "isError": true,  "isOrigin": false },
    { "id": "s6", "parentId": "s5", "nodeId": "5b9e0c1a-0008-4000-8000-000000000008", "startMs": 74, "durationMs": 3000, "statusCode": 504,  "errorCode": "DB_TIMEOUT",        "isError": true,  "isOrigin": true }
  ]
}
```

對應的瀑布圖：

```
8f2a41c7 · 14:12:31 · 總耗時 3.12 秒 · 失敗 · 代表性
POST /checkout       ████████████████████████████████  3.12s  502
 ├ verify_token      █                                 0.02s  200
 └ create_order       ███████████████████████████████  3.09s  500
    ├ reserve         █                                0.04s  200
    └ charge            ██████████████████████████████ 3.04s  504
       └ payments_db    ██████████████████████████████ 3.00s  504 ◀ 錯誤來源
```

### 5.4 LogEntry：最近的 log

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| timestamp | string | ✓ | 時間 |
| requestId | string | ✓ | 請求 id，可與請求追蹤對照 |
| service | string | ✓ | 服務名稱 |
| nodeId | uuid | ✓ | 節點 id |
| level | `'info' \| 'warn' \| 'error'` | ✓ | 等級：業務錯誤與用戶端錯誤為 `warn`，其他錯誤為 `error` |
| statusCode | number \| null | ✓ | 狀態碼 |
| errorCode | string | ✓ | 錯誤代碼 |
| kind | ErrorKind | ✓ | 錯誤種類 |
| message | string | ✓ | **原始**錯誤訊息（未正規化，包含實際的數字與 ID） |

```json
{
  "timestamp": "2026-11-27T06:12:31Z",
  "requestId": "8f2a41c7",
  "service": "payment",
  "nodeId": "5b9e0c1a-0008-4000-8000-000000000008",
  "level": "error",
  "statusCode": 504,
  "errorCode": "DB_TIMEOUT",
  "kind": "system",
  "message": "DB timeout after 3021ms (pool=10/10 busy)"
}
```

### 5.5 RequestListItem：請求清單的一筆

邊欄的最慢／最快 10 筆，以及「匯出明細」的每一列（排序規則見 rules.md 第 8 章）。點擊一筆時，以 `requestId` 取得它的 RequestTrace。

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| requestId | string | ✓ | 請求 id |
| errorGroupId | uuid | ✓ | 錯誤類型 id |
| occurredAt | string | ✓ | 發生時間（到毫秒） |
| durationMs | number | ✓ | 總耗時 |
| entryStatusCode | number | ✓ | 入口回給使用者的狀態碼 |
| originDurationMs | number | ✓ | 錯誤來源那一段的耗時（呼叫失敗時為呼叫端那一段） |
| statusCode | number \| null | ✓ | 錯誤來源那一段的狀態碼；沒有回應時為 `null` |
| errorCode | string | ✓ | 錯誤來源那一段的錯誤代碼，畫面用它顯示原因（逾時、拒絕） |
| message | string | ✓ | 原始錯誤訊息（未正規化） |

```json
{
  "requestId": "4c8783f1",
  "errorGroupId": "e7a1d2c3-0001-4000-8000-000000000101",
  "occurredAt": "2026-11-27T06:13:05.412Z",
  "durationMs": 3204,
  "entryStatusCode": 502,
  "originDurationMs": 3081,
  "statusCode": 504,
  "errorCode": "DB_TIMEOUT",
  "message": "DB timeout 3204ms"
}
```

API：`GET /api/errors/{id}/requests`、`GET /api/requests/{requestId}?errorGroupId=…`（參數見 `docs/spec/backend.md` 7.8、7.9）。

### 5.6 Analysis：AI 分析

在邊欄點擊「分析」時取得（API 見 `docs/spec/backend.md` 7.11）。`generated` 的結果存在後端（保留 7 天），打開邊欄時先顯示這個錯誤類型最近一次的分析。

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| status | `'generated' \| 'retrieval_only'` | ✓ | `generated`：由 LLM 產生；`retrieval_only`：沒有金鑰或 LLM 失敗，只回檢索結果 |
| summary | string | ✓ | 可能的原因（一段話）；`retrieval_only` 時為空字串 |
| steps | string[] | ✓ | 建議的排查步驟；`retrieval_only` 時為 `[]` |
| sources | AnalysisSource[] | ✓ | 引用的 runbook 段落，依相關度排序 |
| from | string | ✓ | 分析時段的開始（ISO 8601，UTC） |
| to | string | ✓ | 分析時段的結束 |
| createdAt | string | ✓ | 分析的時間 |

AnalysisSource：

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| doc | string | ✓ | runbook 檔名 |
| title | string | ✓ | 段落標題 |
| excerpt | string | ✓ | 段落內容摘錄 |

```json
{
  "status": "generated",
  "summary": "payments_db 自 14:00 起大量逾時，部分請求在 0.2 秒內被拒絕，符合連線池耗盡的情況。",
  "steps": ["確認 payments_db 的連線數與慢查詢", "檢查 14:00 前後是否有部署或批次作業"],
  "sources": [{ "doc": "database-timeout.md", "title": "連線池耗盡", "excerpt": "當連線數達到上限時，新的查詢會立即被拒絕……" }],
  "from": "2026-11-27T05:30:00.000Z",
  "to": "2026-11-27T06:30:00.000Z",
  "createdAt": "2026-11-27T06:32:10.000Z"
}
```

---

### 5.7 DemoStatus：展示模式狀態

只有後端以 Demo 模式啟動時取得；正常模式的 Demo API 回傳 404。

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| enabled | boolean | ✓ | 固定為 `true` |
| now | string | ✓ | Demo 虛擬時間（ISO 8601 UTC，也是目前資料範圍的結束） |

```json
{
  "enabled": true,
  "now": "2026-12-01T05:00:00.000Z"
}
```

---

## 6. 前端狀態（不從後端取得）

### 6.1 AppNotification：收集通知

每收到一次 CollectionResult，前端新增一則通知。摘要在建立通知時計算好存起來，之後不再變動。

| 欄位 | 型別 | 必填 | 說明 |
|---|---|---|---|
| id | uuid | ✓ | 通知 id（前端產生） |
| collectedAt | string | ✓ | 收集完成的時間（= CollectionResult 的 `collectedAt`） |
| from / to | string | ✓ | 這次收集涵蓋的時段，點通知時選取時段切換到這段 |
| errorCount | number | ✓ | 這次收集的 `system` + `network` 錯誤次數總和 |
| sourceCount | number | ✓ | 這次收集中有系統錯誤的錯誤來源數 |
| severity | `'error' \| 'warning' \| 'none'` | ✓ | 這次收集中最嚴重的錯誤來源嚴重度；沒有系統錯誤為 `'none'`。決定通知的顏色 |
| gapServices | string[] | ✓ | 這次收集中沒有資料的服務；`gaps` 的 `service` 為 `null` 時填所有服務；沒有時為 `[]` |
| isBackfill | boolean | ✓ | 是否為補收 |
| read | boolean | ✓ | 是否已讀 |

```json
{
  "id": "c0ffee00-0001-4000-8000-000000000001",
  "collectedAt": "2026-11-27T06:15:08Z",
  "from": "2026-11-27T06:10:00Z",
  "to": "2026-11-27T06:15:00Z",
  "errorCount": 94,
  "sourceCount": 2,
  "severity": "error",
  "gapServices": [],
  "isBackfill": false,
  "read": false
}
```

畫面上顯示為「🔴 14:15 收集完成 · 94 筆錯誤 · 2 個錯誤來源」（DB 逾時 84 次 + 呼叫逾時 10 次；信用卡被拒 3 次是業務錯誤，不計入）。
點擊時，選取時段切換為 14:10–14:15，payments_db 與 create_order → charge 的泡泡一起發光。

---

## 7. 由前端計算、不存起來的資料

計算方式的細節見 `rules.md`（R5–R7）；這裡列出有哪些，以及用到哪些資料。

| 資料 | 怎麼算 | 範例 |
|---|---|---|
| 某時段的請求數 | 時間範圍內 NodeMetricBucket 的 `requests` 加總 | 14:00–15:00 的 payments_db：12 個時間桶加總 = 3,410 |
| 某時段的錯誤次數 | 時間範圍內 ErrorCountBucket 的 `count` 加總 | DB 逾時 14:00–15:00 = 377 |
| 錯誤率 | 錯誤來源的 `system` + `network` 錯誤次數 ÷ 該位置的請求數（不是把每個時間桶的錯誤率平均） | 377 ÷ 3,410 = 11.1% |
| 某時段的 p95 | 時間範圍內各時間桶 `p95Ms` 的**最大值** | 14:00–15:00 的 payments_db = 3,021 ms |
| 泡泡數字 | 選取時段內，同一個位置所有 ErrorGroup 的次數加總（套用篩選後） | payments_db 的泡泡 = 377 |
| 泡泡嚴重度 | 依錯誤率對照門檻常數；p95 不影響嚴重度 | 11.1% ≥ 5% → 錯誤 |
| 受影響節點 | 位置為節點：`propagationPath[1..]`；位置為呼叫：`propagationPath` 全部（被呼叫端不算，見 rules R6.3） | charge、create_order、POST /checkout |
| 節點的失敗請求數 | 時間範圍內該節點的 `errors` 加總（同一個請求只算一次） | create_order = 437（被 DB 逾時與呼叫逾時拖累） |
| 節點本身的錯誤率 | 節點的 `errors` 總和 ÷ `requests` 總和（點節點本身時，顯示在側邊欄） | create_order = 437 ÷ 3,410 = 12.8% |
| 影響的請求數 | ErrorGroup：`propagationPath` 最後一個節點是入口時為次數，否則為 0；錯誤來源：所屬 ErrorGroup 加總（rules R6.5） | payments_db = 377；被處理掉的錯誤 = 0 |
| 影響的請求比例 | 入口節點的 `errors` 總和 ÷ 入口節點的 `requests` 總和 | (POST /checkout + GET /products 的 errors) ÷ 兩者的 requests |
| 泡泡旁的「+N」 | 最新一次 CollectionResult 中，該位置的錯誤次數 | +87 |
| 點通知時要發光的泡泡 | 通知的 `from`～`to` 期間，有 `system` 或 `network` 錯誤的錯誤來源 | payments_db、create_order → charge |
| 連線 | 每個節點的每個 `parents` 元素 → 一條「parent → 節點」的連線 | charge → payments_db |

---

## 8. 待討論

目前沒有待討論的事項。

已決定，並已寫進 `rules.md`：

- 429 限流歸為 `client`：不是錯誤來源，不影響嚴重度，也沒有「限流」分類
- 延遲（p95）不影響嚴重度：平台只抓已經發生的錯誤

---

## 9. 後端階段再處理

以下屬於「資料怎麼產生」，前端階段只依本文件的格式使用假資料，後端階段再寫進後端 spec：

| 項目 | 做法方向 |
|---|---|
| 偵測來源斷線 | 心跳：每個來源每 30 秒回報一次，超過 1 分鐘沒回報判定斷線，記入 gaps（`source_offline`） |
| 偵測收集程式斷線 | 收集程式記錄每次執行的時間；重新啟動時比對上次執行時間，得知漏了哪些時間桶（`collector_offline`） |
| log 暫存與補收 | log 先寫進資料表；收集程式記住處理到第幾筆，恢復後從那裡繼續讀，重算受影響的時間桶並以 `isBackfill: true` 推送 |
| 瀏覽器重新連線補資料 | SSE 每次推送以 CollectionResult 的 `to` 作為事件編號；瀏覽器重新連線時自動附上 `Last-Event-ID`，後端補送之後的資料 |
