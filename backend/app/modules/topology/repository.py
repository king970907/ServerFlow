import sqlite3


def services(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    return conn.execute("SELECT name, description FROM services ORDER BY rowid").fetchall()


def nodes(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    # 一個節點可能有多個呼叫端：用 group_concat 合成一個欄位，Python 再拆開
    return conn.execute(
        """
        SELECT n.id, n.label, n.service, n.kind, group_concat(p.parent_id) AS parents
        FROM nodes n
        LEFT JOIN node_parents p ON p.node_id = n.id
        GROUP BY n.id
        ORDER BY n.id
        """
    ).fetchall()
