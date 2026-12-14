"""
判定規則（docs/rules/rules.md 第 1–4 章）：把一筆請求的 span 判定成錯誤類型。
這裡只有純函式，不碰資料庫，方便用手寫的 span 測試。
"""

import json
import re
import uuid
from dataclasses import dataclass

# ── 資料結構 ──


@dataclass(frozen=True)
class Span:
    """spans 資料表的一列（假服務或真實服務送來的 log）。"""

    request_id: str
    span_id: str
    parent_span_id: str | None
    node_id: str
    started_at: str
    duration_ms: int
    status_code: int | None
    error_code: str | None
    kind_label: str | None  # 服務在 log 上標示的種類，可能沒有
    message: str | None
    peer_node_id: str | None = None


@dataclass(frozen=True)
class Location:
    type: str  # 'node' 或 'call'
    node_id: str | None = None
    caller_id: str | None = None
    callee_id: str | None = None


@dataclass(frozen=True)
class Origin:
    """一筆請求裡的一個錯誤來源，以及它的傳播路徑。"""

    location: Location
    span: Span  # 錯誤來源那一段（呼叫失敗時是呼叫端那一段）
    path: tuple[Span, ...]  # path[0] 是錯誤來源（呼叫失敗時是呼叫端），往上到停止為止


# ── R1 錯誤種類 ──

ERROR_KINDS = {"system", "network"}  # 只有這兩種算錯誤，合稱「系統錯誤」
CALL_FAILURE_CODES = {"CALL_TIMEOUT", "CONNECTION_REFUSED"}


def is_failed(span: Span) -> bool:
    """這段有沒有回錯誤（任何種類）：有錯誤代碼、沒有回應、或 4xx／5xx。"""
    return span.error_code is not None or span.status_code is None or span.status_code >= 400


def error_kind(span: Span) -> str:
    """R1：429 一律是 client；log 有標示就照標示；都沒有就當成 system。"""
    if span.status_code == 429:
        return "client"
    return span.kind_label or "system"


def is_error(span: Span) -> bool:
    """R3.1：只有 system 與 network 算出錯；業務錯誤、用戶端錯誤不算。"""
    return is_failed(span) and error_kind(span) in ERROR_KINDS


# ── R2 訊息正規化 ──

_UUID = re.compile(
    r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"
)
# 16 進位編號：8 碼以上，而且同時有英文和數字（避免把一般單字或純數字當成編號）
_HEX = re.compile(r"\b(?=[0-9a-fA-F]*[a-fA-F])(?=[0-9a-fA-F]*\d)[0-9a-fA-F]{8,}\b")
_SKU = re.compile(r"\b[A-Za-z]+-\d+\b")  # 商品編號：A-1029
_NUMBER = re.compile(r"\d+(?:\.\d+)?")


def normalize(message: str) -> str:
    """R2：先換 uuid 與編號，再換數字（避免編號裡的數字先被換掉）。"""
    for pattern in (_UUID, _HEX, _SKU):
        message = pattern.sub("<ID>", message)
    return _NUMBER.sub("<N>", message)


# ── R3 錯誤來源與傳播路徑 ──


def find_origins(spans: list[Span]) -> list[Origin]:
    """
    一筆請求的錯誤來源。
    - 系統錯誤（R3.2）：出錯的 span，它的下游都沒有出錯 → 這個節點；
      呼叫失敗（CALL_TIMEOUT 等），且被呼叫端沒有 span 或沒有回應 → 這一次呼叫
    - 業務錯誤、用戶端錯誤：也記成錯誤類型（統計、匯出用），但不往上傳播
    """
    by_id = {s.span_id: s for s in spans}
    children: dict[str, list[Span]] = {}
    for s in spans:
        if s.parent_span_id:
            children.setdefault(s.parent_span_id, []).append(s)

    origins: list[Origin] = []
    for span in spans:
        if not is_failed(span):
            continue
        kids = children.get(span.span_id, [])
        if not is_error(span):
            # 業務錯誤、用戶端錯誤：路徑只有自己
            origins.append(Origin(Location("node", node_id=span.node_id), span, (span,)))
            continue
        if any(is_error(k) for k in kids):
            continue  # 下游有出錯：不是來源，是受影響的節點
        origins.append(Origin(_location(span, kids), span, _path(span, by_id, children)))
    return origins


def _location(span: Span, kids: list[Span]) -> Location:
    if span.error_code in CALL_FAILURE_CODES and span.peer_node_id:
        callee_spans = [k for k in kids if k.node_id == span.peer_node_id]
        if not callee_spans or all(k.status_code is None for k in callee_spans):
            return Location("call", caller_id=span.node_id, callee_id=span.peer_node_id)
    return Location("node", node_id=span.node_id)


def _path(
    origin: Span, by_id: dict[str, Span], children: dict[str, list[Span]]
) -> tuple[Span, ...]:
    """
    R3.3：從錯誤來源沿著 parent 往上；上層也出錯就加進路徑，沒有出錯就停止。
    上層在這之後又呼叫了別的下游、而且那個下游也出錯時，上層的失敗是後面那個造成的，也停止
    （依序呼叫時，最後一個出錯的下游才是上層失敗的原因）。
    """
    path = [origin]
    current = origin
    while current.parent_span_id and (parent := by_id.get(current.parent_span_id)):
        if not is_error(parent):
            break
        later_errors = [
            k for k in children.get(parent.span_id, [])
            if k.span_id != current.span_id and k.started_at > current.started_at and is_error(k)
        ]  # fmt: skip
        if later_errors:
            break
        path.append(parent)
        current = parent
    return tuple(path)


# ── R3.5 錯誤的識別 ──

_NAMESPACE = uuid.UUID("7d0b5a52-4a8e-4a39-9a8c-2f5f6b1b8e10")


def group_key(origin: Origin) -> str:
    """識別 = location + 正規化後的訊息 + 傳播路徑經過的節點。"""
    loc = origin.location
    return json.dumps(
        [loc.type, loc.node_id, loc.caller_id, loc.callee_id,
         normalize(origin.span.message or ""), [s.node_id for s in origin.path]],
        ensure_ascii=False,
    )  # fmt: skip


def group_id(origin: Origin) -> str:
    """同樣的識別一定得到同樣的 id（uuid5），重新啟動也不會變。"""
    return str(uuid.uuid5(_NAMESPACE, group_key(origin)))


# ── R4 錯誤分類 ──


def category(origin: Origin, node_kinds: dict[str, str]) -> str:
    """R4：由上往下比對，第一條符合的就是分類。呼叫失敗看被呼叫端的節點種類。"""
    loc = origin.location
    node_kind = node_kinds.get(loc.callee_id if loc.type == "call" else loc.node_id or "")
    if node_kind == "database":
        return "database"
    if node_kind == "cache":
        return "cache"
    if node_kind == "external":
        return "thirdParty"
    if origin.span.status_code == 504 or origin.span.error_code == "CALL_TIMEOUT":
        return "timeout"
    if origin.span.status_code == 500:
        return "codeError"
    return "uncategorized"
