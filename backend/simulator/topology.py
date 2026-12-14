"""假服務的電商系統：5 個服務、12 個節點（data-model 1.4，id 和前端假資料相同）。"""

from dataclasses import dataclass

SERVICES = {
    "gateway": "對外入口，轉發請求到各服務",
    "auth": "驗證登入 token",
    "order": "建立與查詢訂單",
    "payment": "付款與金流串接",
    "inventory": "商品列表與庫存預留",
}


@dataclass(frozen=True)
class Node:
    id: str
    label: str
    service: str
    kind: str  # api / database / cache / external


def _id(n: int) -> str:
    return f"5b9e0c1a-{n:04d}-4000-8000-{n:012d}"


CHECKOUT = Node(_id(1), "POST /checkout", "gateway", "api")
PRODUCTS = Node(_id(2), "GET /products", "gateway", "api")
VERIFY_TOKEN = Node(_id(3), "verify_token", "auth", "api")
REDIS = Node(_id(4), "redis", "auth", "cache")
CREATE_ORDER = Node(_id(5), "create_order", "order", "api")
ORDER_DB = Node(_id(6), "order_db", "order", "database")
CHARGE = Node(_id(7), "charge", "payment", "api")
PAYMENTS_DB = Node(_id(8), "payments_db", "payment", "database")
PAYMENT_PROVIDER = Node(_id(9), "金流 API", "payment", "external")
LIST_PRODUCTS = Node(_id(10), "list_products", "inventory", "api")
RESERVE = Node(_id(11), "reserve", "inventory", "api")
INVENTORY_DB = Node(_id(12), "inventory_db", "inventory", "database")

NODES = [
    CHECKOUT, PRODUCTS, VERIFY_TOKEN, REDIS, CREATE_ORDER, ORDER_DB,
    CHARGE, PAYMENTS_DB, PAYMENT_PROVIDER, LIST_PRODUCTS, RESERVE, INVENTORY_DB,
]  # fmt: skip

ENTRIES = [CHECKOUT, PRODUCTS]

# 每個節點依序呼叫哪些下游（rules 3.6：依序呼叫，前一個失敗後面就不呼叫）
CALLS: dict[Node, list[Node]] = {
    CHECKOUT: [VERIFY_TOKEN, CREATE_ORDER],
    VERIFY_TOKEN: [REDIS],
    CREATE_ORDER: [ORDER_DB, RESERVE, CHARGE],
    CHARGE: [PAYMENTS_DB, PAYMENT_PROVIDER],
    RESERVE: [INVENTORY_DB],
    PRODUCTS: [LIST_PRODUCTS],
    LIST_PRODUCTS: [INVENTORY_DB],
}


def parents_of(node: Node) -> list[Node]:
    """誰會呼叫這個節點（由 CALLS 反推）。"""
    return [caller for caller, callees in CALLS.items() if node in callees]
