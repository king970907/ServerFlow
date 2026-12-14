"""把假服務產生的資料寫進資料庫：服務註冊、span、心跳。假服務只寫這幾張表。"""

import sqlite3
from datetime import datetime

from app.db import transaction
from simulator.clock import iso
from simulator.generate import Batch, generate_bucket
from simulator.topology import NODES, SERVICES, parents_of


def register_services(conn: sqlite3.Connection) -> None:
    """服務註冊：把服務、節點、呼叫關係寫進資料庫（就像服務啟動時向平台註冊自己）。"""
    with transaction(conn):
        conn.executemany(
            "INSERT OR REPLACE INTO services (name, description) VALUES (?, ?)",
            SERVICES.items(),
        )
        conn.executemany(
            "INSERT OR REPLACE INTO nodes (id, label, service, kind) VALUES (?, ?, ?, ?)",
            [(n.id, n.label, n.service, n.kind) for n in NODES],
        )
        conn.executemany(
            "INSERT OR REPLACE INTO node_parents (node_id, parent_id) VALUES (?, ?)",
            [(n.id, p.id) for n in NODES for p in parents_of(n)],
        )


def write_batch(conn: sqlite3.Connection, batch: Batch) -> None:
    """寫入一個時間桶的 span 與心跳；INSERT OR REPLACE 讓同一個時間桶重寫也不會重複。"""
    with transaction(conn):
        conn.executemany(
            """
            INSERT OR REPLACE INTO spans (request_id, span_id, parent_span_id, node_id,
              started_at, duration_ms, status_code, error_code, kind, message, peer_node_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            batch.spans,
        )
        conn.executemany(
            "INSERT OR REPLACE INTO heartbeats (service, beat_at) VALUES (?, ?)",
            batch.heartbeats,
        )


def write_bucket(conn: sqlite3.Connection, bucket_start: datetime) -> None:
    write_batch(conn, generate_bucket(bucket_start))


def bucket_written(conn: sqlite3.Connection, bucket_start: datetime) -> bool:
    row = conn.execute(
        "SELECT 1 FROM heartbeats WHERE beat_at = ? LIMIT 1", (iso(bucket_start),)
    ).fetchone()
    return row is not None
