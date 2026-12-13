"""Kelompok Kosakata & Kanji: import set Master Kotoba / kelompok kanji referensi, Favorit dari soal, notice duplikat."""
import pytest

from app.seed.vocab_seed import load, seed_vocab
from app.services import card_groups_service, kanji_ref
from tests.conftest import register

SENT = "彼は周囲の反対を押し切って、自分の信念を貫いた。"


@pytest.fixture
def vocab(db):
    entries = load()
    out = seed_vocab(db, [e for e in entries if e["l"] == 5][:130])
    db.commit()
    return out


def test_kanji_groups_are_stable_chunks_of_100():
    g = card_groups_service.kanji_groups(1)
    assert len(g) == -(-len(kanji_ref.chars_at_level(1)) // 100) and all(len(x) == 100 for x in g[:-1])
    assert card_groups_service.kanji_groups(1) == g


def test_import_vocab_group_skips_existing(client, vocab):
    register(client)
    groups = client.get("/api/v1/cards/groups?kind=vocabulary&level=5").json()["items"]
    assert [x["title"] for x in groups] == ["Kosakata 1", "Kosakata 2"] and groups[0]["size"] == 100
    first = groups[0]
    vid = client.get(f"/api/v1/vocab/sets/{first['set_id']}/words?limit=1").json()["items"][0]["vocabulary_id"]
    client.post(f"/api/v1/vocab/words/{vid}/collect")
    r = client.post("/api/v1/cards/groups/import", json={"kind": "vocabulary", "level": 5, "number": 1})
    assert r.status_code == 200, r.text
    assert r.json() == {"created": 99, "existing": 1}
    again = client.post("/api/v1/cards/groups/import", json={"kind": "vocabulary", "level": 5, "number": 1}).json()
    assert again == {"created": 0, "existing": 100}
    assert client.get("/api/v1/cards/groups?kind=vocabulary&level=5").json()["items"][0]["collected"] == 100
    assert client.post("/api/v1/cards/groups/import", json={"kind": "vocabulary", "level": 5, "number": 9}).status_code == 404


def test_import_kanji_group(client):
    register(client)
    groups = client.get("/api/v1/cards/groups?kind=kanji&level=5").json()["items"]
    assert groups and groups[0]["title"] == "Kanji 1"
    first = card_groups_service.kanji_groups(5)[0][0]
    client.post("/api/v1/cards", json={"kind": "kanji", "term": first, "meaning_id": "milik saya"})
    out = client.post("/api/v1/cards/groups/import", json={"kind": "kanji", "level": 5, "number": 1}).json()
    assert out["existing"] == 1 and out["created"] == groups[0]["size"] - 1
    cards = client.get("/api/v1/cards?kind=kanji&limit=200").json()["items"]
    mine = next(c for c in cards if c["term"] == first)
    assert mine["meaning_id"] == "milik saya"  # kartu lama tidak ditimpa
    other = next(c for c in cards if c["term"] != first)
    assert other["origin"] == "source" and other["details"]["meaning_en"]


def test_quick_save_from_question_is_favorite_and_notices(client):
    register(client)
    q = client.post("/api/v1/questions", json={
        "category": "vocabulary", "stem_ja": SENT,
        "options": [{"text_ja": "しゅうい"}, {"text_ja": "しゅうえ"}, {"text_ja": "しゅい"}, {"text_ja": "すうい"}],
        "correct_position": 1}).json()
    ctx = {"selected_text": "周囲", "sentence": SENT, "source_module": "question_bank", "question_id": q["id"]}
    r = client.post("/api/v1/collect/quick", json={"text": "周囲", "context": ctx})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "saved" and r.json()["notice"] == "保存済み"
    card = r.json()["card"]
    assert card["kind"] == "vocabulary" and card["reading"] == "しゅうい" and card["details"]["meaning_en"]
    again = client.post("/api/v1/collect/quick", json={"text": "周囲", "context": ctx}).json()
    assert again["status"] == "exists" and again["notice"] == "言葉あり" and again["card"]["id"] == card["id"]
    k = client.post("/api/v1/collect/quick", json={"text": "貫", "context": {**ctx, "selected_text": "貫"}}).json()
    assert k["card"]["kind"] == "kanji" and k["notice"] == "保存済み"
    # kartu biasa (bukan dari soal) tidak masuk Favorit
    client.post("/api/v1/cards", json={"kind": "vocabulary", "term": "納得", "reading": "なっとく", "meaning_id": "paham"})
    fav = client.get("/api/v1/cards?favorite=true").json()
    assert fav["total"] == 2 and {c["term"] for c in fav["items"]} == {"周囲", "貫"}
    assert client.get("/api/v1/cards/stats").json()["favorite"] == 2
    assert client.get("/api/v1/cards?q=surroundings").json()["total"] == 1  # cari arti Inggris dari kamus
    assert client.post("/api/v1/collect/quick", json={"text": "abc"}).status_code == 422
