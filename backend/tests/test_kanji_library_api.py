"""API Kanji Library per level JLPT (subset dataset asli supaya cepat)."""
import pytest

from app.ai.providers import get_provider
from app.core.config import get_settings
from app.seed import kanji_seed
from tests.conftest import register

API = "/api/v1/kanji-library"
PER_LEVEL = 12


@pytest.fixture
def kanji(db):
    data = kanji_seed.load()
    keep, seen = [], {}
    must = {"祭", "分", "日", "一"}
    for e in data["entries"]:
        lv = e["level"] or 0
        if e["c"] in must or seen.get(lv, 0) < PER_LEVEL:
            keep.append(e)
            seen[lv] = seen.get(lv, 0) + 1
    kanji_seed.seed_kanji(db, {"meta": data["meta"], "entries": keep})
    db.commit()
    return {e["c"]: e for e in keep}


@pytest.fixture
def mock_ai(monkeypatch):
    monkeypatch.setattr(get_settings(), "ai_provider", "mock")
    get_provider.cache_clear()
    yield
    get_provider.cache_clear()


def test_overview_and_levels(client, kanji):
    register(client)
    ov = client.get(f"{API}/overview").json()
    assert [lv["level"] for lv in ov["levels"]] == [5, 4, 3, 2, 1, 0]
    n5 = ov["levels"][0]
    assert n5["total"] == sum(1 for e in kanji.values() if e["level"] == 5)
    assert n5["studied"] == 0 and n5["not_studied"] == n5["total"] and n5["progress_pct"] == 0
    assert ov["outside_total"] >= 1 and "bukan daftar resmi" in ov["level_note"]
    assert "Waller" in ov["attribution"]


def test_list_filters_and_sort(client, kanji):
    register(client)
    r = client.get(f"{API}/kanji", params={"level": 2}).json()
    assert r["total"] == sum(1 for e in kanji.values() if e["level"] == 2)
    assert all(c["level"] == 2 for c in r["items"])
    freqs = [c["frequency"] or 9999 for c in r["items"]]
    assert freqs == sorted(freqs)
    by_strokes = client.get(f"{API}/kanji", params={"level": 2, "sort": "strokes"}).json()["items"]
    assert [c["stroke_count"] for c in by_strokes] == sorted(c["stroke_count"] for c in by_strokes)
    only = client.get(f"{API}/kanji", params={"level": 2, "strokes_min": 11, "strokes_max": 11}).json()["items"]
    assert only and all(c["stroke_count"] == 11 for c in only)
    # pencarian: karakter, arti Inggris, bacaan kana, romaji
    assert client.get(f"{API}/kanji", params={"level": -1, "q": "祭"}).json()["items"][0]["character"] == "祭"
    assert "祭" in [c["character"] for c in client.get(f"{API}/kanji", params={"level": -1, "q": "まつ"}).json()["items"]]
    assert "祭" in [c["character"] for c in client.get(f"{API}/kanji", params={"level": -1, "q": "matsuri"}).json()["items"]]
    assert "日" in [c["character"] for c in client.get(f"{API}/kanji", params={"level": -1, "q": "day"}).json()["items"]]
    # di luar daftar Waller: tanpa level
    out = client.get(f"{API}/kanji", params={"level": 0}).json()["items"]
    assert "分" in [c["character"] for c in out] and all(c["level"] is None for c in out)


def test_detail_has_sources_and_no_fake_indonesian(client, kanji):
    register(client)
    d = client.get(f"{API}/kanji/祭").json()
    assert d["level"] == 2 and d["stroke_count"] == 11 and d["radical"] == "示"
    assert d["on"][0]["reading"] == "サイ" and d["on"][0]["romaji"] == "sai"
    assert d["words"] and d["words"][0]["source"] == "jmdict" and d["sentences"][0]["source"] == "tatoeba"
    assert d["meaning_id"] is None and d["words"][0]["id"] is None
    assert d["stroke"]["asset_path"] == "/kanjivg/0796d.json" and d["stroke"]["matches_reference"]
    assert {ls["source"] for ls in d["level_sources"]} == {"waller", "jisho_check", "kanjidic2_old_jlpt"}
    assert {"kanjidic2", "jmdict", "kanjivg", "waller"} <= {s["code"] for s in d["sources"]}
    assert client.get(f"{API}/kanji/x").status_code == 404


def test_status_bookmark_progress_per_level(client, kanji):
    register(client)
    assert client.post(f"{API}/kanji/日/status", json={"status": "mastered"}).json()["status"] == "mastered"
    assert client.post(f"{API}/kanji/一/status", json={"status": "review"}).json()["status"] == "review"
    assert client.post(f"{API}/kanji/祭/status", json={"status": "learning"}).json()["status"] == "learning"
    assert client.post(f"{API}/kanji/祭/bookmark", json={"bookmarked": True}).json()["bookmarked"] is True
    ov = client.get(f"{API}/overview").json()
    n5 = next(lv for lv in ov["levels"] if lv["level"] == 5)
    n2 = next(lv for lv in ov["levels"] if lv["level"] == 2)
    assert n5["mastered"] == 1 and n5["review"] == 1 and n5["studied"] == 2
    assert n2["learning"] == 1 and n2["bookmarked"] == 1 and n5["progress_pct"] > 0
    assert ov["bookmarked"] == 1
    assert [c["character"] for c in client.get(f"{API}/kanji", params={"level": 5, "status": "review"}).json()["items"]] == ["一"]
    assert client.post(f"{API}/kanji/一/status", json={"status": "not_started"}).json()["status"] == "not_started"
    # Satu kartu per kanji (tidak duplikat walau statusnya diubah berkali-kali)
    cards = client.get("/api/v1/cards", params={"kind": "kanji"})
    if cards.status_code == 200 and isinstance(cards.json(), dict) and "items" in cards.json():
        assert len([c for c in cards.json()["items"] if c["term"] == "祭"]) == 1


def test_review_quiz_and_wrong_answers(client, kanji):
    register(client)
    r = client.post(f"{API}/kanji/日/review", json={"grade": "again", "mode": "meaning"}).json()
    assert r["status"] == "review"
    r = client.post(f"{API}/kanji/一/review", json={"grade": "good"}).json()
    assert r["status"] == "learning" and r["interval_days"] == 1
    q = client.get(f"{API}/quiz", params={"level": 5, "mode": "meaning", "n": 5, "seed": 1}).json()
    assert len(q["questions"]) == 5
    for x in q["questions"]:
        assert len(x["options"]) == 4 and len(set(x["options"])) == 4 and 0 <= x["answer_index"] < 4
    wrong = client.get(f"{API}/quiz", params={"level": 5, "mode": "reading", "source": "wrong"}).json()
    assert wrong["pool"] == 1 and wrong["questions"][0]["character"] == "日"
    st = client.get(f"{API}/study", params={"level": 5, "source": "due"}).json()
    assert st["total_due"] == 1 and st["items"][0]["character"] == "日"


def test_translate_with_ai_label(client, kanji, mock_ai):
    register(client)
    r = client.post(f"{API}/translate", params={"char": "祭"}).json()
    assert r["filled"] == 1 and r["remaining"] == 0
    d = client.get(f"{API}/kanji/祭").json()
    assert d["meaning_id"].startswith("[MOCK]") and d["meaning_id_origin"] == "ai_generated"
    assert d["words"][0]["id"].startswith("[MOCK]") and d["words"][0]["id_origin"] == "ai_generated"
    assert d["sentences"][0]["id"].startswith("[MOCK]")
    r = client.post(f"{API}/translate", params={"level": 5}).json()
    assert r["filled"] == sum(1 for e in kanji.values() if e["level"] == 5) and r["remaining"] == 0


def test_export(client, kanji):
    register(client)
    r = client.get(f"{API}/export", params={"format": "csv", "level": 5})
    assert r.status_code == 200 and "CC BY-SA 4.0" in r.text and "N5" in r.text
    j = client.get(f"{API}/export", params={"format": "json"}).json()
    assert j["license"] == "CC BY-SA 4.0" and len(j["kanji"]) == len(kanji)
