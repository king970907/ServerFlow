"""同時有很多請求時（打開邊欄會同時發出 4 個），每個都要成功，不能互相干擾。"""

from concurrent.futures import ThreadPoolExecutor

W = {"from": "2026-11-28T06:00:00Z", "to": "2026-11-28T06:30:00Z"}


def test_concurrent_requests_do_not_interfere(seeded):
    gid = seeded.get("/api/error-groups").json()[0]["id"]
    paths = [f"/api/errors/{gid}/{p}" for p in ("summary", "trace", "logs", "requests")]

    def hit(i):
        return seeded.get(paths[i % 4], params=W).status_code

    with ThreadPoolExecutor(max_workers=8) as pool:
        codes = list(pool.map(hit, range(400)))
    assert set(codes) == {200}
