"""
假服務的劇本（docs/mock/mock-scenario.md）：流量、延遲、故障、斷線。
時間一律寫台灣時間的「時:分」，同一個時段每天都會發生。
只有假服務知道這份劇本；平台（app/）只看得到寫出來的 span。
"""

from dataclasses import dataclass

from simulator.topology import (
    CHARGE,
    CHECKOUT,
    CREATE_ORDER,
    INVENTORY_DB,
    LIST_PRODUCTS,
    ORDER_DB,
    PAYMENT_PROVIDER,
    PAYMENTS_DB,
    PRODUCTS,
    REDIS,
    RESERVE,
    VERIFY_TOKEN,
    Node,
)  # fmt: skip

# ── 流量 ──

# 入口每 5 分鐘的基本請求數（倍率 1.0 時）
# 比前端假資料少（300／800），讓 24 小時的 span 控制在幾十萬筆，啟動只要幾秒
ENTRY_REQUESTS = {CHECKOUT: 120, PRODUCTS: 200}

# 每小時的流量倍率（台灣時間 0 點起）
HOURLY_TRAFFIC = [
    0.3, 0.25, 0.2, 0.2, 0.2, 0.25, 0.4, 0.6, 0.8, 0.95, 1, 1,
    1.05, 1, 1, 0.95, 0.9, 0.95, 1.1, 1.25, 1.3, 1.2, 0.9, 0.5,
]  # fmt: skip

# M11 沒有流量的時段：半夜沒人看商品
NO_TRAFFIC = [("02:00", "06:00", PRODUCTS)]

# create_order 只有 95% 的結帳會走到（其餘在 verify 階段就結束，例如購物車是空的）
CALL_RATIO = {(CHECKOUT, CREATE_ORDER): 0.95, (CHARGE, PAYMENT_PROVIDER): 0.97}

# ── 延遲：每個節點自己花的時間（毫秒，約略的 p95）──

BASE_LATENCY_MS = {
    CHECKOUT: 30, PRODUCTS: 20, VERIFY_TOKEN: 10, REDIS: 3, CREATE_ORDER: 40,
    ORDER_DB: 15, CHARGE: 30, PAYMENTS_DB: 25, PAYMENT_PROVIDER: 250,
    LIST_PRODUCTS: 30, RESERVE: 20, INVENTORY_DB: 10,
}  # fmt: skip

# 只有變慢、沒有錯誤的時段（M10）
SLOW = [
    ("17:00", "17:40", INVENTORY_DB, 1600),
    ("20:00", "20:40", PAYMENT_PROVIDER, 1200),
]


# ── 故障 ──


@dataclass(frozen=True)
class Fault:
    """在某個時段，某個節點有一定比例的請求會出錯。"""

    node: Node
    start: str
    end: str
    rate: float
    status_code: int | None  # None：沒有回應（呼叫失敗）
    error_code: str
    message: str  # 原始訊息；{ms}、{n}、{id} 會換成實際的值
    kind: str | None = None  # 服務在 log 標示的種類；None 代表沒有標（R1 會當成 system）
    duration_ms: int | None = None  # 出錯時這一段花的時間；None 用平常的延遲
    handled_by_caller: bool = False  # 呼叫端自己處理掉，不往上報錯
    callee: Node | None = None  # 呼叫失敗：node 呼叫 callee 時沒有回應
    fast_fail: tuple[float, int, int, str] | None = None  # (比例, 耗時, 狀態碼, 錯誤代碼)


ALL_DAY = ("00:00", "24:00")

FAULTS = [
    # M1 一路傳到入口；M15 其中 5% 是連線池滿了，很快被拒絕
    Fault(PAYMENTS_DB, "14:00", "14:20", 0.31, 504, "DB_TIMEOUT", "DB timeout {ms}ms",
          duration_ms=3000, fast_fail=(0.05, 20, 503, "DB_POOL_EXHAUSTED")),
    Fault(PAYMENTS_DB, "14:20", "15:00", 0.01, 504, "DB_TIMEOUT", "DB timeout {ms}ms",
          duration_ms=3000),
    # M2 呼叫失敗：create_order 呼叫 charge 等不到回應
    Fault(CREATE_ORDER, "14:10", "14:40", 0.035, 504, "CALL_TIMEOUT",
          "call payment timed out after {ms}ms", kind="network", duration_ms=3000, callee=CHARGE),
    # M7 業務錯誤：信用卡被拒、庫存不足（呼叫端照常處理，不算失敗）
    Fault(CHARGE, *ALL_DAY, 0.012, 402, "CARD_DECLINED", "card declined by issuer (code {n})",
          kind="business", handled_by_caller=True),
    Fault(RESERVE, "11:40", "12:40", 0.08, 409, "OUT_OF_STOCK", "stock not enough (sku={id})",
          kind="business", handled_by_caller=True),
    # M4 M5 偶發、而且被呼叫端處理掉（create_order 改用備案）
    Fault(ORDER_DB, "09:00", "22:00", 0.002, 504, "DB_TIMEOUT", "DB timeout {ms}ms",
          duration_ms=3000, handled_by_caller=True),
    # 第三方 503
    Fault(PAYMENT_PROVIDER, "20:00", "20:40", 0.5, 503, "PROVIDER_UNAVAILABLE",
          "503 Service Unavailable"),
    # M8 限流、請求格式錯誤（入口自己回 4xx，不往下呼叫）
    Fault(CHECKOUT, "20:05", "20:30", 0.02, 429, "RATE_LIMITED", "rate limit exceeded ({n}/min)"),
    Fault(CHECKOUT, *ALL_DAY, 0.005, 422, "VALIDATION_ERROR",
          "invalid request body: {id} is required", kind="client"),
    # M9 未分類
    Fault(CHARGE, "16:00", "16:30", 0.01, 502, "UNKNOWN", "unexpected EOF"),
    # M3 同一個來源往兩個方向傳播
    Fault(INVENTORY_DB, "10:00", "10:20", 0.04, 504, "DB_TIMEOUT", "DB timeout {ms}ms",
          duration_ms=3000),
    # 快取斷線
    Fault(REDIS, "22:10", "22:25", 0.9, 503, "CACHE_UNAVAILABLE", "connection reset by peer"),
    # 程式錯誤
    Fault(VERIFY_TOKEN, "08:00", "08:10", 0.02, 500, "INTERNAL_ERROR",
          "NullPointerException in TokenParser"),
    Fault(CREATE_ORDER, "09:30", "09:50", 0.25, 500, "INTERNAL_ERROR",
          "KeyError: 'shipping_address'"),
]  # fmt: skip

# M16 只發生一次的錯誤：07:15 那個時間桶剛好 1 筆
ONE_OFF = [
    ("07:15", Fault(CREATE_ORDER, *ALL_DAY, 0, 500, "INTERNAL_ERROR",
                    "ValueError: invalid coupon {id}", duration_ms=800)),
]  # fmt: skip

# ── 斷線 ──

# M13 收集程式斷線：18:00–18:09 沒有收集，18:00–18:03 的 log 遺失
COLLECTOR_OFFLINE = ("18:00", "18:09")
LOGS_LOST = ("18:00", "18:03")


def collector_down(boundary) -> bool:
    """收集程式在這個時間點是不是當機了（18:05 那次）。18:00 那次還在，18:10 已經恢復。"""
    from simulator.clock import minutes_of_day, taipei_minutes

    start, end = (minutes_of_day(t) for t in COLLECTOR_OFFLINE)
    return start < taipei_minutes(boundary) < end


# M14 只有 inventory 服務斷線：不送 log、也不送心跳
SOURCE_OFFLINE = [("21:00", "21:10", "inventory")]
