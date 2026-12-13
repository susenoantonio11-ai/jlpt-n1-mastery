"""Buku kosakata dan kanji: simpan dari pembahasan, upsert tanpa duplikat, review SM-2, isolasi antar user."""
from tests.conftest import register


def _card(**kw):
    return {"kind": "vocabulary", "term": "納得", "reading": "なっとく", "meaning_id": "setuju, paham", **kw}


def test_create_upsert_and_list(client):
    register(client)
    r = client.post("/api/v1/cards", json=_card(from_ai=True, details={"example_ja": "納得できない"}))
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["origin"] == "ai_generated" and c["srs"] is None
    # simpan ulang istilah yang sama memperbarui, bukan menduplikasi
    r2 = client.post("/api/v1/cards", json=_card(meaning_id="paham betul", from_ai=True))
    assert r2.status_code == 200 and r2.json()["id"] == c["id"]
    assert r2.json()["details"]["example_ja"] == "納得できない"
    client.post("/api/v1/cards", json={"kind": "kanji", "term": "覆", "meaning_id": "menutupi, membalik",
                                       "details": {"onyomi": ["フク"], "kunyomi": ["おお.う"]}})
    lst = client.get("/api/v1/cards").json()
    assert lst["total"] == 2
    assert client.get("/api/v1/cards?kind=kanji").json()["items"][0]["term"] == "覆"
    assert client.get("/api/v1/cards?q=paham").json()["total"] == 1


def test_verified_card_not_overwritten_by_ai(client):
    register(client)
    c = client.post("/api/v1/cards", json=_card(from_ai=True)).json()
    p = client.patch(f"/api/v1/cards/{c['id']}", json={"meaning_id": "arti versi saya", "verified": True}).json()
    assert p["origin"] == "user"
    again = client.post("/api/v1/cards", json=_card(meaning_id="versi AI baru", from_ai=True)).json()
    assert again["meaning_id"] == "arti versi saya" and again["origin"] == "user"


def test_bulk_and_review_flow(client):
    register(client)
    r = client.post("/api/v1/cards/bulk", json={"cards": [_card(), _card(term="覆す", reading="くつがえす"), _card()]})
    assert r.status_code == 200, r.text
    assert r.json()["created"] == 2 and r.json()["updated"] == 1
    st = client.get("/api/v1/cards/stats").json()
    assert st["vocabulary"] == 2 and st["new"] == 2 and st["due_now"] == 0
    queue = client.get("/api/v1/cards/review").json()
    assert len(queue) == 2
    good = client.post(f"/api/v1/cards/{queue[0]['id']}/review", json={"grade": "good"}).json()
    assert good["srs"]["interval_days"] == 1 and good["srs"]["correct_count"] == 1
    again = client.post(f"/api/v1/cards/{queue[1]['id']}/review", json={"grade": "again"}).json()
    assert again["srs"]["incorrect_count"] == 1
    st = client.get("/api/v1/cards/stats").json()
    assert st["new"] == 0 and st["reviewed_today"] == 2
    assert client.post(f"/api/v1/cards/{queue[0]['id']}/review", json={"grade": "meh"}).status_code == 422
    assert client.delete(f"/api/v1/cards/{queue[0]['id']}").status_code == 204
    assert client.get("/api/v1/cards").json()["total"] == 1


def test_cards_are_private_and_source_must_be_visible(client):
    register(client)
    c = client.post("/api/v1/cards", json=_card()).json()
    q = client.post("/api/v1/questions", json={
        "category": "vocabulary", "stem_ja": "彼の説明に＿＿した。",
        "options": [{"text_ja": "納得"}, {"text_ja": "説得"}], "correct_position": 1}).json()
    ok = client.post("/api/v1/cards", json=_card(term="説得", reading="せっとく", source_question_id=q["id"]))
    assert ok.status_code == 201
    assert client.get(f"/api/v1/cards?source_question_id={q['id']}").json()["total"] == 1
    client.post("/api/v1/auth/logout")
    register(client, email="other@example.com")
    assert client.get("/api/v1/cards").json()["total"] == 0
    assert client.patch(f"/api/v1/cards/{c['id']}", json={"note": "x"}).status_code == 404
    assert client.post("/api/v1/cards", json=_card(source_question_id=q["id"])).status_code == 404


def test_level_filter_and_week_stats(client):
    register(client)
    # 祭 tidak punya level isian, levelnya diambil dari perkiraan referensi KANJIDIC/Waller
    from app.services import kanji_ref
    lv = kanji_ref.get("祭")["j"]
    client.post("/api/v1/cards", json={"kind": "kanji", "term": "祭", "meaning_id": "festival"})
    client.post("/api/v1/cards", json=_card())
    items = client.get(f"/api/v1/cards?level={lv}").json()["items"]
    assert [c["term"] for c in items] == ["祭"]
    assert items[0]["jlpt_level"] == lv and items[0]["jlpt_level_estimated"] is True
    other = 1 if lv != 1 else 2
    assert client.get(f"/api/v1/cards?level={other}&kind=kanji").json()["total"] == 0
    assert client.get("/api/v1/cards?level=6").status_code == 422
    st = client.get("/api/v1/cards/stats").json()
    assert st["vocabulary_week"] == 1 and st["kanji_week"] == 1 and st["due_next_24h"] == 0
    # due_only: kartu baru tidak ikut antrean spaced repetition
    assert len(client.get("/api/v1/cards/review").json()) == 2
    assert client.get("/api/v1/cards/review?due_only=true").json() == []
