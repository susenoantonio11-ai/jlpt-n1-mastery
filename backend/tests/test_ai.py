"""Phase 4: furigana analisis morfologi, pengayaan AI (mock), AI Assistant, AI Tutor, Grammar Library."""
import pytest

from app.ai.providers import get_provider
from app.core.config import get_settings
from app.models import GrammarPattern
from app.models.enums import ContentOrigin, VerificationStatus
from tests.conftest import register


@pytest.fixture
def mock_ai(monkeypatch):
    monkeypatch.setattr(get_settings(), "ai_provider", "mock")
    get_provider.cache_clear()
    yield
    get_provider.cache_clear()


@pytest.fixture
def no_ai(monkeypatch):
    monkeypatch.setattr(get_settings(), "ai_provider", "none")
    get_provider.cache_clear()
    yield
    get_provider.cache_clear()


def _q(client, **kw):
    body = {
        "category": "grammar", "stem_ja": "社長の鶴の一声で計画が覆された。",
        "options": [{"text_ja": "にもかかわらず"}, {"text_ja": "ものの"}, {"text_ja": "からには"}, {"text_ja": "どころか"}],
        "correct_position": 2, "difficulty": 4, **kw,
    }
    r = client.post("/api/v1/questions", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _expl(q, kind, language=None):
    return next((e for e in q["explanations"] if e["kind"] == kind and (language is None or e["language"] == language)), None)


def test_furigana_works_without_ai(client, no_ai):
    register(client)
    q = _q(client)
    r = client.post(f"/api/v1/questions/{q['id']}/furigana")
    assert r.status_code == 200, r.text
    f = _expl(r.json()["question"], "furigana", "ja")
    assert f["origin"] == "analyzer"
    toks = f["content"]["tokens"]
    assert {"s": "覆", "r": "くつがえ"} in toks
    assert {"s": "社長", "r": "しゃちょう"} in toks
    assert len(f["content"]["options"]) == 4


def test_enrich_requires_ai(client, no_ai):
    register(client)
    q = _q(client)
    r = client.post(f"/api/v1/questions/{q['id']}/enrich")
    assert r.status_code == 503 and r.json()["error"]["code"] == "ai_not_configured"
    assert client.get("/api/v1/ai/status").json()["configured"] is False


def test_enrich_with_mock_keeps_human_content_and_key(client, mock_ai, db):
    register(client)
    db.add(GrammarPattern(pattern="〜ものの", reading="ものの", meaning_id="walaupun", formation="V普通形+ものの",
                          jlpt_level=2, origin=ContentOrigin.USER, verification_status=VerificationStatus.VERIFIED))
    db.commit()
    q = _q(client, translation_id="Terjemahan saya sendiri.")
    r = client.post(f"/api/v1/questions/{q['id']}/enrich")
    assert r.status_code == 200, r.text
    out = r.json()
    d = out["question"]
    assert out["key_status"] == "agrees"
    # terjemahan user tidak ditimpa AI
    assert "translation_id" in out["skipped_human_content"]
    assert d["translation_id"] == "Terjemahan saya sendiri."
    # penjelasan AI tersimpan dengan asal dan status yang jujur
    ca = _expl(d, "correct_answer")
    assert ca["origin"] == "ai_generated" and ca["verification_status"] == "needs_review"
    assert _expl(d, "vocabulary")["content"]["items"][0]["word"] == "納得"
    assert len(_expl(d, "distractors")["content"]["options"]) == 4
    assert _expl(d, "furigana", "ja") is not None
    # kunci jawaban soal tidak berubah
    assert [o["is_correct"] for o in d["options"]] == [False, True, False, False]
    assert d["answer_origin"] == "user_verified"
    assert out["linked_grammar"] == ["〜ものの"]
    assert any(g["pattern"] == "〜ものの" for g in d["grammar"])
    # v2: soal bunpou mendapat pola kalimat dan key point, bukan panduan dokkai
    sa = _expl(d, "sentence_analysis")["content"]
    assert sa["pattern"]["formula"] and len(sa["pattern"]["breakdown"]) >= 1
    assert sa["reading_guide"] is None
    assert len(_expl(d, "exam_strategy")["content"]["key_points"]) >= 1
    assert _expl(d, "kanji")["content"]["items"][0]["character"]


def test_enrich_reading_gets_reading_guide(client, mock_ai):
    register(client)
    q = _q(client, category="reading", passage_ja="日本の働き方は変わりつつある。しかし課題も多い。")
    d = client.post(f"/api/v1/questions/{q['id']}/enrich").json()["question"]
    sa = _expl(d, "sentence_analysis")["content"]
    assert sa["pattern"] is None
    g = sa["reading_guide"]
    assert g["main_idea_id"] and g["evidence_ja"]


def test_enrich_without_key_is_ai_suggested(client, mock_ai):
    register(client)
    q = _q(client, correct_position=None)
    out = client.post(f"/api/v1/questions/{q['id']}/enrich").json()
    assert out["key_status"] == "ai_suggested"
    d = out["question"]
    assert d["answer_origin"] == "unknown"
    assert not any(o["is_correct"] for o in d["options"])


def test_edit_marks_ai_stale_and_drops_furigana(client, mock_ai):
    register(client)
    q = _q(client)
    client.post(f"/api/v1/questions/{q['id']}/enrich")
    body = {"category": "grammar", "stem_ja": "全く別の文になった。",
            "options": [{"text_ja": "あ"}, {"text_ja": "い"}], "correct_position": 1, "difficulty": 3}
    d = client.put(f"/api/v1/questions/{q['id']}", json=body).json()
    assert _expl(d, "furigana", "ja") is None
    assert _expl(d, "vocabulary")["content"]["stale"] is True


def test_assist(client, mock_ai):
    register(client)
    r = client.post("/api/v1/ai/assist", json={"stem_ja": "彼は忙しい（　　）、毎日ジムに通っている。",
                                               "options": ["にもかかわらず", "ものの"], "correct_position": 2})
    assert r.status_code == 200, r.text
    a = r.json()
    assert a["category"] == "grammar" and a["answer_conflict"] is True
    assert a["reading"].startswith("かれはいそがしい")


def test_daily_limit(client, mock_ai, monkeypatch):
    register(client)
    monkeypatch.setattr(get_settings(), "ai_daily_limit_per_user", 1)
    body = {"stem_ja": "テスト", "options": ["あ", "い"]}
    assert client.post("/api/v1/ai/assist", json=body).status_code == 200
    r = client.post("/api/v1/ai/assist", json=body)
    assert r.status_code == 429 and r.json()["error"]["code"] == "ai_daily_limit"


def test_tutor_conversation(client, mock_ai):
    register(client)
    q = _q(client)
    r = client.post("/api/v1/ai/tutor/messages", json={"content": "Kenapa jawabannya ものの?", "question_id": q["id"]})
    assert r.status_code == 200, r.text
    c = r.json()
    assert [m["role"] for m in c["messages"]] == ["user", "assistant"]
    r2 = client.post("/api/v1/ai/tutor/messages", json={"content": "Contoh lain?", "conversation_id": c["id"]})
    assert len(r2.json()["messages"]) == 4
    assert len(client.get("/api/v1/ai/tutor/conversations").json()) == 1
    client.cookies.clear()
    register(client, email="other@example.com")
    assert client.get(f"/api/v1/ai/tutor/conversations/{c['id']}").status_code == 404
    assert client.post("/api/v1/ai/tutor/messages", json={"content": "x", "conversation_id": c["id"]}).status_code == 404


def test_grammar_library(client, db):
    register(client)
    db.add(GrammarPattern(pattern="〜をよそに", reading="をよそに", meaning_id="tanpa memedulikan", formation="N+をよそに",
                          jlpt_level=1, origin=ContentOrigin.USER, verification_status=VerificationStatus.VERIFIED))
    db.commit()
    items = client.get("/api/v1/grammar", params={"q": "よそ"}).json()
    assert len(items) == 1 and items[0]["question_count"] == 0
    d = client.get(f"/api/v1/grammar/{items[0]['id']}").json()
    assert d["pattern"] == "〜をよそに" and d["related"] == []


def test_applied_ai_text_keeps_ai_origin(client):
    register(client)
    q = _q(client, translation_id="Terjemahan dari AI.", explanation="Penjelasan saya.",
           generated_fields={"translation_id": "ai_generated"})
    assert _expl(q, "translation_id")["origin"] == "ai_generated"
    assert _expl(q, "translation_id")["verification_status"] == "needs_review"
    assert _expl(q, "correct_answer")["origin"] == "user"
