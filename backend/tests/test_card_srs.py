"""Tahap 5: jadwal SM-2 terpisah per jenis kartu, statistik hafalan, daftar belum dikuasai, riwayat review."""

from tests.conftest import register


def _mk(client, kind, term, reading=""):
    return client.post("/api/v1/cards", json={"kind": kind, "term": term, "reading": reading, "meaning_id": "x"}).json()


def test_separate_schedules_stats_and_history(client):
    register(client)
    v = _mk(client, "vocabulary", "祭り", "まつり")
    _mk(client, "vocabulary", "納得", "なっとく")
    k = _mk(client, "kanji", "祭")
    # antrean per jenis hanya berisi jenis itu
    assert {c["kind"] for c in client.get("/api/v1/cards/review?kind=kanji").json()} == {"kanji"}
    r = client.post(f"/api/v1/cards/{v['id']}/review", json={"grade": "good"}).json()
    assert r["status"] == "learning"
    client.post(f"/api/v1/cards/{k['id']}/review", json={"grade": "again"})

    sv = client.get("/api/v1/cards/srs-stats?kind=vocabulary").json()
    sk = client.get("/api/v1/cards/srs-stats?kind=kanji").json()
    assert sv["total"] == 2 and sv["new"] == 1 and sv["reviewed_today"] == 1 and sv["accuracy"] == 1.0
    assert sk["total"] == 1 and sk["new"] == 0 and sk["accuracy"] == 0.0 and sk["reviews_total"] == 1
    assert len(sv["forecast"]) == 7 and sum(d["count"] for d in sv["forecast"]) == 1  # jatuh tempo besok
    assert sv["not_mastered"] == 2 and sv["by_status"]["learning"] == 1

    h = client.get("/api/v1/cards/history?days=7").json()
    assert h["total"] == 2 and h["streak"] == 1 and h["active_days"] == 1
    today = h["days"][-1]
    assert today["vocabulary"] == 1 and today["kanji"] == 1 and today["correct"] == 1
    assert {x["term"] for x in h["recent"]} == {"祭り", "祭"}
    assert client.get("/api/v1/cards/srs-stats?kind=kata").status_code == 422


def test_auto_mastered_and_not_mastered_filter(client):
    register(client)
    c = _mk(client, "kanji", "覆")
    for _ in range(4):  # 1 -> 6 -> ~16 -> ~42 hari
        out = client.post(f"/api/v1/cards/{c['id']}/review", json={"grade": "easy"}).json()
    assert out["srs"]["interval_days"] >= 21 and out["status"] == "mastered"
    other = _mk(client, "kanji", "祭")
    nm = client.get("/api/v1/cards?not_mastered=true").json()
    assert [x["term"] for x in nm["items"]] == [other["term"]]
    # lupa lagi -> kembali dipelajari
    assert client.post(f"/api/v1/cards/{c['id']}/review", json={"grade": "again"}).json()["status"] == "learning"
    # menghapus kartu ikut menghapus riwayatnya
    assert client.delete(f"/api/v1/cards/{c['id']}").status_code == 204
    assert client.get("/api/v1/cards/history").json()["total"] == 0
