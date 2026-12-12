"""Vocabulary Library: level N5-N1, set 100 kata, database otomatis, koleksi pribadi, duplikat, progres, flashcard, CSV."""
import pytest

from app.ai.providers import get_provider
from app.core.config import get_settings
from app.models import GrammarPattern, StudyCard, VocabSet, Vocabulary
from app.seed.vocab_seed import load, seed_vocab
from tests.conftest import register

API = "/api/v1/vocab"
SENT = "彼は周囲の反対を押し切って、自分の信念を貫いた。"


@pytest.fixture
def vocab(db):
    """Subset database: 230 kata N1 (3 set), 120 kata N3 (2 set, termasuk 周囲), 30 kata N5."""
    entries = load()
    pick = [e for e in entries if e["l"] == 1][:230] + [e for e in entries if e["l"] == 3][:119] + \
        [e for e in entries if e["t"] == "周囲"] + [e for e in entries if e["l"] == 5][:30]
    out = seed_vocab(db, pick)
    db.commit()
    return out


@pytest.fixture
def mock_ai(monkeypatch):
    monkeypatch.setattr(get_settings(), "ai_provider", "mock")
    get_provider.cache_clear()
    yield
    get_provider.cache_clear()


def _sets(client, level, personal=False):
    r = client.get(f"{API}/sets", params={"level": level, "personal": personal})
    assert r.status_code == 200, r.text
    return r.json()["items"]


def _words(client, set_id, **params):
    r = client.get(f"{API}/sets/{set_id}/words", params=params)
    assert r.status_code == 200, r.text
    return r.json()["items"]


def test_levels_sets_and_database(client, db, vocab):
    register(client)
    ov = client.get(f"{API}/overview").json()
    # 1: semua level N5-N1 tersedia
    assert [lv["code"] for lv in ov["levels"]] == ["N5", "N4", "N3", "N2", "N1"]
    assert ov["database_total"] == 380 and "perkiraan" in ov["attribution"]
    # 2 + 3: tiap level punya beberapa set, default 100 kata per set
    n1 = _sets(client, 1)
    assert [s["number"] for s in n1] == [1, 2, 3] and [s["word_count"] for s in n1] == [100, 100, 30]
    words = _words(client, n1[0]["id"])
    assert len(words) == 100 and [w["position"] for w in words[:3]] == [1, 2, 3]
    w = words[0]
    # 4: entri punya data Jepang + Inggris dari kamus. Arti Indonesia kosong sampai diisi (AI/user)
    assert w["term"] and w["reading"] and w["romaji"] and w["meanings_en"] and w["jlpt_level"] == 1
    assert w["level_source"] == "waller_list" and w["meaning_id"] is None and w["in_collection"] is False
    # 6: database otomatis bisa dicari (kanji, kana, romaji, arti Inggris)
    hit = client.get(f"{API}/words", params={"q": "周囲"}).json()
    assert hit["items"][0]["term"] == "周囲" and hit["items"][0]["jlpt_level"] == 3
    assert client.get(f"{API}/words", params={"q": "shuui"}).json()["total"] >= 1
    assert client.get(f"{API}/words", params={"q": "surroundings", "level": 3}).json()["total"] >= 1
    # Contoh kalimat Tatoeba dengan bacaan dan terjemahan Inggris
    d = client.get(f"{API}/words/{hit['items'][0]['vocabulary_id']}").json()
    assert d["examples"] and d["examples"][0]["source"] == "tatoeba" and d["examples"][0]["en"]
    assert d["examples"][0]["reading"]
    # Seed idempoten
    assert seed_vocab(db, None)["skipped"] is False  # subset -> data lengkap ditambahkan
    assert seed_vocab(db, None)["skipped"] is True


def test_translate_set_with_ai_label(client, vocab, mock_ai):
    register(client)
    s = _sets(client, 5)[0]
    total = s["word_count"]
    filled, rounds = 0, 0
    while True:
        r = client.post(f"{API}/sets/{s['id']}/translate")
        assert r.status_code == 200, r.text
        filled += r.json()["filled"]
        rounds += 1
        if r.json()["remaining"] == 0:
            break
    assert filled == total and rounds == 2  # 25 kata per panggilan
    w = _words(client, s["id"])[0]
    assert w["meaning_id"].startswith("[MOCK]") and w["meaning_id_origin"] == "ai_generated"
    d = client.get(f"{API}/words/{w['vocabulary_id']}").json()
    if d["examples"]:
        assert d["examples"][0]["id_origin"] == "ai_generated"


def test_collect_duplicates_progress_and_isolation(client, db, vocab):
    register(client)
    s = _sets(client, 1)[0]
    w = _words(client, s["id"])[0]
    # Ambil kata dari database: dua kali tetap satu kartu (7: duplikat dicegah)
    r1 = client.post(f"{API}/words/{w['vocabulary_id']}/collect")
    r2 = client.post(f"{API}/words/{w['vocabulary_id']}/collect")
    assert r1.status_code == 201 and r2.status_code == 200
    assert db.query(StudyCard).filter(StudyCard.vocabulary_id == w["vocabulary_id"]).count() == 1
    assert r1.json()["source"] == "automatic"
    # Tambah manual kata yang sama -> 409
    r = client.post(f"{API}/my", json={"term": w["term"], "reading": w["reading"], "meaning_id": "x"})
    assert r.status_code == 409 and r.json()["error"]["card_id"] == r1.json()["card_id"]
    # 8: status tersimpan dan progres set terhitung
    w2 = _words(client, s["id"])[1]
    assert client.put(f"{API}/words/{w2['vocabulary_id']}/state", json={"status": "mastered", "bookmarked": True}).status_code == 200
    s1 = _sets(client, 1)[0]
    assert s1["mastered"] == 1 and s1["collected"] == 2 and s1["progress_pct"] == 1.0 and s1["last_activity"]
    assert _words(client, s["id"], bookmarked=True)[0]["vocabulary_id"] == w2["vocabulary_id"]
    ov = client.get(f"{API}/overview").json()
    assert ov["mastered"] == 1 and ov["collection_total"] == 2 and ov["automatic"] == 2
    assert next(lv for lv in ov["levels"] if lv["level"] == 1)["mastered"] == 1
    # Kartu otomatis masuk set pribadi N1
    mine = _sets(client, 1, personal=True)
    assert len(mine) == 1 and mine[0]["word_count"] == 2
    # Isolasi user
    client.post("/api/v1/auth/logout")
    register(client, email="other@example.com")
    assert client.get(f"{API}/overview").json()["collection_total"] == 0
    assert client.get(f"{API}/my/{r1.json()['card_id']}").status_code == 404
    assert _sets(client, 1)[0]["mastered"] == 0


def test_manual_add_edit_move_level_delete(client, db, vocab):
    register(client)
    body = {"term": "改竄", "reading": "かいざん", "meaning_id": "pemalsuan", "meaning_en": "falsification",
            "category": "noun", "jlpt_level": 1, "example": {"ja": "データを改竄する。", "id": "Memalsukan data.",
                                                              "en": "To falsify data."}}
    r = client.post(f"{API}/my", json=body)
    assert r.status_code == 201, r.text
    c = r.json()
    assert c["source"] == "manual" and c["jlpt_level"] == 1 and c["level_source"] == "user" and c["set_number"] == 1
    assert c["example"]["reading"] and c["example"]["id"] == "Memalsukan data." and c["meaning_id_origin"] == "user"
    assert client.post(f"{API}/my", json=body).status_code == 409
    # Kata manual yang ada di database otomatis tertaut ke master (tidak dobel saat diambil dari database)
    n5 = _words(client, _sets(client, 5)[0]["id"])[0]
    r = client.post(f"{API}/my", json={"term": n5["term"], "reading": n5["reading"], "meaning_id": "arti saya"})
    assert r.status_code == 201 and r.json()["vocabulary_id"] == n5["vocabulary_id"]
    assert client.post(f"{API}/words/{n5['vocabulary_id']}/collect").json()["card_id"] == r.json()["card_id"]
    w = _words(client, _sets(client, 5)[0]["id"])[0]
    assert w["meaning_id"] == "arti saya" and w["source"] == "manual"
    # Edit + ganti level + pindah set
    r = client.patch(f"{API}/my/{c['card_id']}", json={"meaning_id": "pemalsuan (dokumen)", "jlpt_level": 2})
    assert r.json()["jlpt_level"] == 2 and r.json()["meaning_id"] == "pemalsuan (dokumen)"
    new_set = client.post(f"{API}/sets", json={"level": 2, "title": "Hukum"}).json()
    assert new_set["number"] == 2 and new_set["personal"]
    r = client.patch(f"{API}/my/{c['card_id']}", json={"set_id": new_set["id"]})
    assert r.json()["set_id"] == new_set["id"] and r.json()["set_number"] == 2
    assert [w["term"] for w in _words(client, new_set["id"])] == ["改竄"]
    # Filter sumber manual/otomatis
    mine = client.get(f"{API}/my", params={"source": "manual"}).json()
    assert mine["total"] == 2
    assert client.get(f"{API}/my", params={"level": 2}).json()["items"][0]["term"] == "改竄"
    assert client.delete(f"{API}/my/{c['card_id']}").status_code == 204
    assert client.get(f"{API}/my", params={"source": "manual"}).json()["total"] == 1
    assert db.query(GrammarPattern).count() == 0  # 10: Vocabulary Library tidak menyentuh Grammar Library


def test_save_from_question_bank_links_question(client, db, vocab):
    register(client)
    q = client.post("/api/v1/questions", json={
        "category": "vocabulary", "stem_ja": SENT, "correct_position": 1,
        "options": [{"text_ja": "しゅうい"}, {"text_ja": "しゅうえ"}, {"text_ja": "しゅい"}, {"text_ja": "すうい"}]}).json()
    p = client.post("/api/v1/collect/preview", json={"kind": "vocabulary", "text": "周囲", "context": SENT,
                                                       "question_id": q["id"]}).json()
    assert p["sentence"] == SENT
    body = {"kind": "vocabulary", "term": p["term"], "reading": p["reading"], "meaning_id": "sekeliling",
            "meaning_en": "surroundings", "jlpt": 3, "field_origin": {"meaning_id": "user"},
            "context": {"selected_text": "周囲", "sentence": SENT, "source_module": "question_bank", "question_id": q["id"]}}
    r = client.post("/api/v1/collect", json=body)
    assert r.status_code == 200 and r.json()["created"], r.text
    # 5: kata dari Bank Soal masuk koleksi manual, level N3, tertaut ke master dan ke soal asalnya
    mine = client.get(f"{API}/my", params={"level": 3}).json()["items"]
    assert len(mine) == 1 and mine[0]["term"] == "周囲" and mine[0]["source"] == "manual" and mine[0]["vocabulary_id"]
    d = client.get(f"{API}/my/{mine[0]['card_id']}").json()
    assert d["questions"][0]["id"] == q["id"] and d["questions"][0]["sentence"] == SENT
    # Database JLPT ikut menampilkan kata ini sebagai sudah dikoleksi
    m = client.get(f"{API}/words/{mine[0]['vocabulary_id']}").json()
    assert m["in_collection"] and m["meaning_id"] == "sekeliling"
    # Simpan lagi kata yang sama -> 409 (tidak dobel)
    assert client.post("/api/v1/collect", json=body).status_code == 409


def test_flashcard_srs_modes(client, db, vocab):
    register(client)
    s = _sets(client, 1)[0]
    sess = client.get(f"{API}/study", params={"mode": "set", "set_id": s["id"], "limit": 10}).json()
    assert len(sess["items"]) == 10 and not sess["items"][0]["in_collection"]
    first = sess["items"][0]
    # 9: menilai kartu dari database membuat kartu + jadwal SM-2
    r = client.post(f"{API}/study/grade", json={"vocabulary_id": first["vocabulary_id"], "grade": "again"})
    assert r.status_code == 200, r.text
    g = r.json()["word"]
    assert g["in_collection"] and g["status"] == "learning" and g["srs"]["incorrect_count"] == 1
    second = sess["items"][1]
    card = client.post(f"{API}/study/grade", json={"vocabulary_id": second["vocabulary_id"], "grade": "good"}).json()["word"]
    for _ in range(4):
        out = client.post(f"{API}/study/grade", json={"card_id": card["card_id"], "grade": "easy"}).json()
    assert out["word"]["status"] == "mastered" and out["word"]["srs"]["interval_days"] >= 21
    wrong = client.get(f"{API}/study", params={"mode": "incorrect"}).json()["items"]
    assert [w["term"] for w in wrong] == [first["term"]]
    due = client.get(f"{API}/study", params={"mode": "due"}).json()["items"]
    assert first["term"] in [w["term"] for w in due] or due == []  # 'again' -> jatuh tempo hari ini/besok
    daily = client.get(f"{API}/study", params={"mode": "daily", "limit": 10}).json()["items"]
    assert len(daily) == 10
    rnd = client.get(f"{API}/study", params={"mode": "random", "level": 5, "limit": 5}).json()["items"]
    assert len(rnd) == 5 and all(w["jlpt_level"] == 5 for w in rnd)
    prog = client.get(f"{API}/progress").json()
    assert len(prog["due_by_day"]) == 7 and prog["overview"]["reviewed_today"] == 2
    # Set yang sudah dikuasai sebagian: kartu dikuasai ditaruh di belakang sesi
    sess2 = client.get(f"{API}/study", params={"mode": "set", "set_id": s["id"], "limit": 100}).json()["items"]
    assert sess2[-1]["status"] == "mastered"


def test_csv_export_import(client, db, vocab):
    register(client)
    client.post(f"{API}/my", json={"term": "改竄", "reading": "かいざん", "meaning_id": "pemalsuan", "jlpt_level": 1,
                                   "example": {"ja": "データを改竄する。", "id": "Memalsukan data."}})
    r = client.get(f"{API}/my/export.csv")
    assert r.status_code == 200 and "text/csv" in r.headers["content-type"]
    text = r.content.decode("utf-8-sig")
    assert text.splitlines()[0].startswith("kanji,hiragana,romaji,arti_id") and "改竄,かいざん" in text
    csv_in = "kanji;hiragana;arti_id;meaning_en;level\n改竄;かいざん;dup;x;N1\n漸次;ぜんじ;berangsur-angsur;gradually;N1\n;;;;\n" \
             + "食べる;たべる;makan;to eat;5\n"
    r = client.post(f"{API}/my/import", files={"file": ("kosakata.csv", csv_in.encode("utf-8"), "text/csv")})
    assert r.status_code == 200, r.text
    assert r.json() == {"created": 2, "duplicates": 1, "errors": []}
    mine = client.get(f"{API}/my", params={"q": "ぜんじ"}).json()["items"]
    assert mine[0]["jlpt_level"] == 1 and mine[0]["meaning_id"] == "berangsur-angsur"
    bad = client.post(f"{API}/my/import", files={"file": ("x.csv", "a,b\n1,2\n".encode(), "text/csv")})
    assert bad.status_code == 422
    assert db.query(VocabSet).filter(VocabSet.owner_id.is_not(None)).count() >= 2
    assert db.query(Vocabulary).count() == 380
