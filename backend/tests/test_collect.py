"""Koleksi kanji/kosakata terpusat dari seleksi teks: identifikasi, preview kamus, AI (mock), duplikat, konteks, status."""
import pytest

from app.ai.providers import get_provider
from app.core.config import get_settings
from tests.conftest import register

API = "/api/v1/collect"
SENT = "彼は周囲の反対を押し切って、自分の信念を貫いた。"


@pytest.fixture
def mock_ai(monkeypatch):
    monkeypatch.setattr(get_settings(), "ai_provider", "mock")
    get_provider.cache_clear()
    yield
    get_provider.cache_clear()


def _question(client, category="vocabulary", **kw):
    body = {"category": category, "stem_ja": SENT,
            "options": [{"text_ja": "しゅうい"}, {"text_ja": "しゅうえ"}, {"text_ja": "しゅい"}, {"text_ja": "すうい"}],
            "correct_position": 1, **kw}
    r = client.post("/api/v1/questions", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _ident(client, text, context=SENT):
    r = client.post(f"{API}/identify", json={"text": text, "context": context})
    assert r.status_code == 200, r.text
    return r.json()


def _save_body(p, enrich=None, **kw):
    """Body simpan seperti yang dikirim modal preview: data kamus + isian AI + konteks."""
    d = p["dictionary"]
    e = enrich or {}
    body = {
        "kind": p["kind"], "term": p["term"], "reading": p["reading"],
        "meaning_id": e.get("meaning_id") or "arti saya", "meaning_en": "; ".join(d["meanings_en"][:2]),
        "pos": (d["pos"] or [""])[0], "jlpt": d["jlpt"], "romaji": p["romaji"] or "",
        "onyomi": d["onyomi"], "kunyomi": d["kunyomi"], "examples": e.get("examples", []),
        "collocations": e.get("collocations", []), "usage_id": e.get("usage_id", ""),
        "field_origin": {"reading": "dictionary", "meaning_en": "dictionary", "meaning_id": "ai" if e else "user"},
        "context": {"selected_text": p["selected_text"], "sentence": p["sentence"],
                    "translation_id": e.get("sentence_translation_id") or None, "translation_from_ai": bool(e),
                    "source_module": "question_bank"},
    }
    body.update(kw)
    return body


def test_identify_kanji_word_inflected_compound(client):
    register(client)
    # TEST 2: satu kanji -> Kanji Library
    k = _ident(client, "貫")
    assert k["selection_type"] == "kanji" and k["recommended"] == "kanji" and set(k["options"]) == {"kanji", "vocabulary"}
    # TEST 3: 貫く adalah verba, bukan kanji tunggal
    v = _ident(client, "貫く")
    assert v["recommended"] == "vocabulary" and v["pos"] == "verb" and v["reading"] == "つらぬく"
    assert [c["character"] for c in v["kanji"]] == ["貫"]
    # bentuk berubah -> bentuk kamus
    inf = _ident(client, "貫いた")
    assert inf["selection_type"] == "inflected" and inf["lemma"] == "貫く" and inf["reading"] == "つらぬく"
    assert _ident(client, "食べます")["lemma"] == "食べる"
    # TEST 4: kata majemuk, kedua tujuan tersedia
    c = _ident(client, "翻訳")
    assert c["selection_type"] == "compound" and c["recommended"] == "vocabulary" and c["options"] == ["vocabulary", "kanji"]
    assert [x["character"] for x in c["kanji"]] == ["翻", "訳"]
    # TEST 9: kanji + kana campur, frasa -> tidak yakin, user pilih sendiri
    ph = _ident(client, "信念を貫いた")
    assert ph["selection_type"] == "phrase" and not ph["confident"] and set(ph["options"]) == {"vocabulary", "kanji"}
    # tanda baca di tepi dibuang, teks non-Jepang ditolak
    assert _ident(client, "「周囲」")["text"] == "周囲"
    assert _ident(client, "abc")["recommended"] is None


def test_save_vocabulary_from_question_with_context(client, mock_ai):
    """TEST 1 dan 8: 周囲 dari kalimat Bank Soal tersimpan dengan bacaan, arti Indonesia/Inggris, dan kalimat sumber."""
    register(client)
    client.post("/api/v1/ai/consent", json={"consent": True})
    q = _question(client)
    p = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "周囲", "context": SENT, "question_id": q["id"]}).json()
    assert p["term"] == "周囲" and p["reading"] == "しゅうい" and p["romaji"] == "shuui"
    assert p["dictionary"]["found"] and "surroundings" in p["dictionary"]["meanings_en"][0] and p["duplicate"] is None
    assert p["sentence_reading"].startswith("かれはしゅうい")
    e = client.post(f"{API}/enrich", json={"kind": "vocabulary", "term": "周囲", "reading": "しゅうい", "context": SENT})
    assert e.status_code == 200, e.text
    e = e.json()
    assert e["meaning_id"].startswith("[MOCK]") and len(e["examples"]) == 3 and e["sentence_translation_id"]
    body = _save_body(p, e)
    body["context"]["question_id"] = q["id"]
    r = client.post(API, json=body)
    assert r.status_code == 200, r.text
    out = r.json()
    card = out["card"]
    assert out["created"] and out["context_added"] and card["origin"] == "ai_generated" and card["status"] == "new"
    assert card["reading"] == "しゅうい" and card["details"]["meaning_en"].startswith("surroundings")
    assert card["context_count"] == 1 and out["library_url"].startswith("/library/vocabulary")
    # muncul di Kosakata Library (dengan status, kelas kata) dan detailnya menyimpan konteks
    lib = client.get("/api/v1/library/vocabulary?q=周囲").json()["items"]
    assert lib[0]["word"] == "周囲" and lib[0]["status"] == "new" and lib[0]["pos"] == "noun"
    d = client.get("/api/v1/library/vocabulary/detail?word=周囲").json()
    ctx = d["collection"]["contexts"][0]
    assert ctx["sentence"] == SENT and ctx["question_id"] == q["id"] and ctx["translation_origin"] == "ai_generated"
    assert ctx["source_module"] == "question_bank" and ctx["selected_text"] == "周囲"
    # baru dikoleksi
    rec = client.get(f"{API}/recent?kind=vocabulary").json()["items"]
    assert rec[0]["card"]["term"] == "周囲" and rec[0]["last_context"]["sentence"] == SENT


def test_save_kanji_from_compound(client):
    """TEST 4: dari 翻訳 simpan kanji 翻 ke Kanji Library dengan data KANJIDIC2."""
    register(client)
    p = client.post(f"{API}/preview", json={"kind": "kanji", "text": "翻訳", "term": "翻", "context": "本を翻訳する。"}).json()
    d = p["dictionary"]
    assert p["term"] == "翻" and d["strokes"] == 18 and "ホン" in d["onyomi"] and d["radical"]["character"] == "羽"
    r = client.post(API, json=_save_body(p, meaning_id="membalik, menerjemahkan"))
    assert r.status_code == 200, r.text
    assert r.json()["card"]["kind"] == "kanji" and r.json()["card"]["origin"] == "user"
    kd = client.get("/api/v1/library/kanji/翻").json()
    assert kd["card_id"] and kd["status"] == "new" and kd["collection"]["contexts"][0]["selected_text"] == "翻訳"
    assert any(i["character"] == "翻" for i in client.get("/api/v1/library/kanji?status=new").json()["items"])
    # kanji tunggal saja yang diterima
    bad = client.post(f"{API}/preview", json={"kind": "kanji", "text": "ほん"})
    assert bad.status_code == 422


def test_duplicate_detection_and_actions(client):
    """TEST 5: kata yang sudah ada terdeteksi, user memilih tambah konteks/contoh/perbarui."""
    register(client)
    p = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "信念", "context": SENT}).json()
    first = client.post(API, json=_save_body(p)).json()
    # seleksi kalimat yang sama lagi -> duplikat dengan konteks yang sama
    again = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "信念", "context": SENT}).json()
    assert again["duplicate"]["card"]["id"] == first["card"]["id"] and again["duplicate"]["same_context"]
    r = client.post(API, json=_save_body(again))
    assert r.status_code == 409 and r.json()["error"]["code"] == "duplicate" and r.json()["error"]["card_id"]
    # kalimat lain -> tambah konteks, tanpa kartu baru
    s2 = "信念を持って生きる。"
    p2 = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "信念", "context": s2}).json()
    assert p2["duplicate"] and not p2["duplicate"]["same_context"]
    r = client.post(API, json=_save_body(p2, action="add_context")).json()
    assert not r["created"] and r["context_added"] and r["card"]["context_count"] == 2
    # tambah contoh kalimat
    s3 = "彼の信念は揺るがない。"
    p3 = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "信念", "context": s3}).json()
    r = client.post(API, json=_save_body(p3, action="add_example")).json()
    assert any(x["ja"] == s3 for x in r["card"]["details"]["examples"]) and r["card"]["context_count"] == 3
    # perbarui isi
    r = client.post(API, json=_save_body(p3, action="update", meaning_id="keyakinan", context=None)).json()
    assert r["card"]["meaning_id"] == "keyakinan" and r["card"]["context_count"] == 3
    assert client.get("/api/v1/cards?kind=vocabulary").json()["total"] == 1


def test_inflected_form_merges_and_homographs_do_not(client):
    register(client)
    p = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "食べる", "context": "ご飯を食べる。"}).json()
    client.post(API, json=_save_body(p))
    # 食べます -> bentuk kamus 食べる, terdeteksi duplikat, bentuk yang ditemukan dicatat
    p2 = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "食べます", "context": "毎日パンを食べます。"}).json()
    assert p2["term"] == "食べる" and p2["duplicate"]
    r = client.post(API, json=_save_body(p2, action="add_context")).json()
    assert "食べます" in r["card"]["details"]["forms"]
    # 生物: せいぶつ dan なまもの adalah kata berbeda
    a = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "生物", "term": "生物", "reading": "せいぶつ"}).json()
    client.post(API, json=_save_body(a, context=None))
    b = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "生物", "term": "生物", "reading": "なまもの"}).json()
    assert b["reading"] == "なまもの" and b["duplicate"] is None
    assert any("せいぶつ" in o["readings"] for o in b["dictionary"]["other_readings"])


def test_reading_context_status_and_isolation(client):
    """TEST 6: konteks bacaan (dokkai) tersimpan dengan sumber. Status belajar bisa diubah. Data per user."""
    register(client)
    passage = "近年、地方の過疎化が深刻だ。若者は都市へ流出し続けている。"
    q = _question(client, category="reading", passage_ja=passage, stem_ja="筆者の考えに合うものはどれか。")
    p = client.post(f"{API}/preview", json={"kind": "vocabulary", "text": "過疎化", "context": "近年、地方の過疎化が深刻だ。",
                                            "question_id": q["id"]}).json()
    body = _save_body(p)
    body["context"].update({"question_id": q["id"], "source_module": "reading", "source_label": q["code"]})
    card = client.post(API, json=body).json()["card"]
    d = client.get("/api/v1/library/vocabulary/detail?word=過疎化").json()
    ctx = d["collection"]["contexts"][0]
    assert ctx["source_module"] == "reading" and ctx["question_id"] == q["id"] and ctx["source_label"] == q["code"]
    assert ctx["sentence"] == "近年、地方の過疎化が深刻だ。"
    # status belajar
    r = client.patch(f"/api/v1/cards/{card['id']}", json={"status": "learning", "bookmarked": True, "difficulty": 4,
                                                          "tags": ["#dokkai", "N1"]}).json()
    assert r["status"] == "learning" and r["bookmarked"] and r["tags"] == ["dokkai", "N1"]
    assert client.get("/api/v1/library/vocabulary?status=learning").json()["total"] == 1
    assert client.get("/api/v1/library/vocabulary?status=mastered").json()["total"] == 0
    assert client.patch(f"/api/v1/cards/{card['id']}", json={"status": "salah"}).status_code == 422
    # user lain tidak melihat koleksi ini dan tidak bisa menghapus konteksnya
    register(client, email="other-collect@example.com")
    assert client.get(f"{API}/recent").json()["items"] == []
    assert client.delete(f"{API}/contexts/{ctx['id']}").status_code == 404
