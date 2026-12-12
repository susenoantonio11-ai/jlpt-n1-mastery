"""Phase 5: Practice Center (mode umpan balik langsung dan mode ujian) dan Mock Examination."""
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.models import ExamSession, LearningProgress
from app.services.srs import quality, sm2
from tests.conftest import register

P = "/api/v1/practice"


def _make(client, n=3, category="grammar", correct=1, **kw):
    ids = []
    for i in range(n):
        body = {"category": category, "stem_ja": f"問題{category}{i}（　　）です。",
                "options": [{"text_ja": f"選択{i}-{j}"} for j in range(1, 5)], "correct_position": correct,
                "difficulty": 3, **kw}
        r = client.post("/api/v1/questions", json=body)
        assert r.status_code == 201, r.text
        ids.append(r.json()["id"])
    return ids


def _opt(item, pos):
    return next(o["id"] for o in item["options"] if o["position"] == pos)


def test_sm2():
    assert sm2(2.5, 0, 0, 5) == (2.6, 1, 1)
    assert sm2(2.6, 1, 1, 4)[1:] == (6, 2)
    assert sm2(2.5, 6, 2, 1) == (1.96, 1, 0)
    assert quality(False, 1000) == 1 and quality(True, 5000) == 5 and quality(True, 120000) == 3


def test_learning_mode_instant_feedback(client, db):
    register(client)
    _make(client, 3)
    _make(client, 1, correct=None)  # tanpa kunci: tidak boleh ikut
    r = client.post(f"{P}/sessions", json={"mode": "learning", "count": 10})
    assert r.status_code == 201, r.text
    s = r.json()
    assert s["total_questions"] == 3 and s["instant_feedback"] is True
    it = s["items"][0]
    assert it["revealed"] is False and it["answer"] is None and it["explanation"] is None
    s = client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": it["question_id"], "option_id": _opt(it, 2),
                                                            "time_spent_ms": 4000}).json()
    it = s["items"][0]
    assert it["revealed"] is True and it["answer"]["is_correct"] is False
    assert it["answer"]["correct_option_id"] == _opt(it, 1)
    # jawaban terkunci
    again = client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": it["question_id"], "option_id": _opt(it, 1)})
    assert again.status_code == 409
    for item in s["items"][1:]:
        s = client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": item["question_id"], "option_id": _opt(item, 1)}).json()
    assert s["status"] == "submitted" and s["correct_count"] == 2
    assert s["breakdown"][0]["correct"] == 2
    lp = db.scalars(select(LearningProgress)).all()
    assert len(lp) == 3
    # review: soal yang salah tadi muncul
    rv = client.post(f"{P}/sessions", json={"mode": "review", "count": 10}).json()
    assert rv["total_questions"] >= 1
    assert it["question_id"] in [x["question_id"] for x in rv["items"]]


def test_exam_mode_hides_key_until_submit(client):
    register(client)
    _make(client, 2)
    s = client.post(f"{P}/sessions", json={"mode": "exam", "count": 2, "time_limit_minutes": 10}).json()
    assert s["instant_feedback"] is False and s["remaining_seconds"] > 500
    it = s["items"][0]
    s = client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": it["question_id"], "option_id": _opt(it, 2)}).json()
    assert s["items"][0]["answer"]["is_correct"] is None and s["items"][0]["answer"]["correct_option_id"] is None
    assert s["correct_count"] is None
    # ganti jawaban boleh sebelum submit
    s = client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": it["question_id"], "option_id": _opt(it, 1)}).json()
    s = client.post(f"{P}/sessions/{s['id']}/mark", json={"question_id": s["items"][1]["question_id"], "marked": True}).json()
    assert s["items"][1]["marked"] is True
    s = client.post(f"{P}/sessions/{s['id']}/submit").json()
    assert s["status"] == "submitted" and s["correct_count"] == 1
    assert s["items"][0]["answer"]["is_correct"] is True
    assert s["items"][1]["answer"]["is_correct"] is False  # tidak dijawab = salah
    assert client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": it["question_id"], "option_id": _opt(it, 2)}).status_code == 409


def test_time_limit_enforced_by_server(client, db):
    register(client)
    _make(client, 2)
    s = client.post(f"{P}/sessions", json={"mode": "exam", "count": 2, "time_limit_minutes": 1}).json()
    row = db.get(ExamSession, s["id"])
    row.started_at = datetime.now(UTC) - timedelta(minutes=5)
    db.commit()
    it = s["items"][0]
    r = client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": it["question_id"], "option_id": _opt(it, 1)})
    assert r.status_code == 409 and r.json()["error"]["code"] == "session_expired"
    assert client.get(f"{P}/sessions/{s['id']}").json()["status"] == "expired"


def test_unverified_keys_opt_in(client):
    register(client)
    ids = _make(client, 2)
    # jadikan satu soal berkunci saran AI lewat import-like origin
    from app.db.session import SessionLocal
    from app.models import Question
    from app.models.enums import AnswerOrigin
    with SessionLocal() as s:
        q = s.get(Question, ids[0])
        q.answer_origin = AnswerOrigin.AI_SUGGESTED
        s.commit()
    a = client.get(f"{P}/availability").json()
    assert a["total"] == 1 and a["unverified_keys"] == 1
    assert client.get(f"{P}/availability", params={"include_unverified_keys": True}).json()["total"] == 2


def test_mock_exam(client):
    register(client)
    _make(client, 4, "kanji")
    _make(client, 4, "vocabulary")
    _make(client, 4, "grammar")
    _make(client, 4, "reading")
    s = client.post(f"{P}/mock", json={"format": "mini"}).json()
    assert s["mode"] == "mock" and s["time_limit_seconds"] > 0
    cats = [i["category"] for i in s["items"]]
    assert cats == sorted(cats, key=["kanji", "vocabulary", "grammar", "reading"].index)
    assert s["config"]["shortage"]  # bank soal kecil: kekurangan dicatat
    for it in s["items"][:5]:
        client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": it["question_id"], "option_id": _opt(it, 1)})
    s = client.post(f"{P}/sessions/{s['id']}/submit").json()
    est = s["estimated_result"]
    assert est["listening_tested"] is False and "bukan skor resmi" in est["disclaimer"]
    assert {x["section"] for x in est["sections"]} == {"言語知識", "読解"}


def test_mock_needs_enough_questions(client):
    register(client)
    _make(client, 3)
    r = client.post(f"{P}/mock", json={"format": "mini"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "not_enough_questions"


def test_session_isolation(client):
    register(client)
    _make(client, 1)
    s = client.post(f"{P}/sessions", json={"mode": "random", "count": 1}).json()
    client.cookies.clear()
    register(client, email="b@example.com")
    assert client.get(f"{P}/sessions/{s['id']}").status_code == 404
    assert client.get(f"{P}/sessions").json() == []
