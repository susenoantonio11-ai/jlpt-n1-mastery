"""Phase 5: Practice Center (mode umpan balik langsung dan mode ujian) dan Mock Examination."""
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from sqlalchemy import select

from app.models import ExamSession, LearningProgress, Question
from app.services.srs import quality, sm2
from tests.conftest import register
from tests.test_ai import mock_ai  # noqa: F401  fixture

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


def _folder(client, name, level=None):
    body = {"name": name, **({"jlpt_level": level} if level else {})}
    r = client.post("/api/v1/media/folders", json=body)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _bank(client, folder, n=4):
    for cat in ("kanji", "vocabulary", "grammar", "reading"):
        _make(client, n, cat, folder_id=folder)


def _rewind(db, sid, seconds):
    """Mundurkan last_tick agar tick berikutnya menghitung waktu berjalan."""
    s = db.get(ExamSession, sid)
    t = dict(s.config["timer"])
    t["last_tick"] = (datetime.fromisoformat(t["last_tick"]) - timedelta(seconds=seconds)).isoformat()
    s.config = {**s.config, "timer": t}
    db.commit()


def test_mock_level_scope_sections_and_estimate(client, db):
    register(client)
    n1, n2 = _folder(client, "N1 2023", 1), _folder(client, "N2 2022", 2)
    _bank(client, n1)
    _bank(client, n2, 2)
    _make(client, 3, "grammar")  # tanpa folder/level: tidak ikut kecuali diminta
    a = client.post(f"{P}/mock/availability", json={"level": 1}).json()
    assert a["total"] == 16 and a["unleveled"] == 3 and a["blueprint"]["pass_total"] == 100
    assert [f["name"] for f in a["folders"]] == ["N1 2023"]
    assert [x["official_minutes"] for x in a["blueprint"]["timed_sections"]] == [110, 55]
    assert client.post(f"{P}/mock/availability", json={"level": 1, "include_unleveled": True}).json()["total"] == 19
    n3 = client.post(f"{P}/mock/availability", json={"level": 3}).json()["blueprint"]
    assert [x["official_minutes"] for x in n3["timed_sections"]] == [30, 70, 40]
    assert client.post(f"{P}/mock/availability", json={"level": 5}).json()["blueprint"]["scoring_sections"][0]["min"] == 38

    r = client.post(f"{P}/mock", json={"level": 1, "source": "bank", "folder_ids": [n1]})
    assert r.status_code == 201, r.text
    s = r.json()
    qids = {i["question_id"] for i in s["items"]}
    assert s["total_questions"] == 16 and s["config"]["level"] == 1
    assert {q.folder_id for q in db.scalars(select(Question).where(Question.id.in_(qids)))} == {uuid.UUID(n1)}
    assert s["timer"]["current"] == 0 and len(s["timer"]["sections"]) == 1  # 聴解 tidak ada soalnya
    # waktu resmi 110 menit, diskalakan karena soal 16 dari target 70
    assert s["timer"]["sections"][0]["limit_s"] == round(110 * 16 / 70) * 60
    items = s["items"]
    for it in items[:8]:
        client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": it["question_id"], "option_id": _opt(it, 1)})
    # jawaban bisa diganti dan tersimpan (autosave per perubahan)
    client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": items[0]["question_id"], "option_id": _opt(items[0], 2)})
    again = client.get(f"{P}/sessions/{s['id']}").json()
    assert again["answered"] == 8 and again["items"][0]["answer"]["is_correct"] is None  # kunci belum dibuka
    s = client.post(f"{P}/sessions/{s['id']}/submit").json()
    est = s["estimated_result"]
    assert est["version"] == 2 and est["verdict"] in ("fail", "undetermined") and "BUKAN skor resmi" in est["disclaimer"]
    by_key = {x["key"]: x for x in est["sections"]}
    assert by_key["listening"]["tested"] is False and by_key["language"]["max"] == 60
    assert est["all_sections_tested"] is False and est["weakest_category"]
    assert est["recommendations"]


def test_mock_section_timer_pause_resume_and_lock(client, db):
    register(client)
    f = _folder(client, "N3 set", 3)
    _bank(client, f, 3)
    s = client.post(f"{P}/mock", json={"level": 3, "folder_ids": [f], "time_mode": "custom", "custom_minutes": 20}).json()
    sid = s["id"]
    t = s["timer"]
    assert [x["key"] for x in t["sections"]] == ["vocab", "grammar_reading"]
    assert sum(x["limit_s"] for x in t["sections"]) == pytest.approx(1200, abs=2)
    assert client.post(f"{P}/sessions/{sid}/tick", json={"resume": True}).status_code == 200
    _rewind(db, sid, 10)
    t = client.post(f"{P}/sessions/{sid}/tick", json={}).json()
    assert 9 <= t["sections"][0]["used_s"] <= 12
    # keluar lama: hanya maksimal 30 detik yang terhitung
    _rewind(db, sid, 3600)
    t = client.post(f"{P}/sessions/{sid}/tick", json={}).json()
    assert t["sections"][0]["used_s"] <= 43 and t["status"] == "in_progress"
    # resume tidak menghitung waktu selama pergi
    _rewind(db, sid, 3600)
    used = client.post(f"{P}/sessions/{sid}/tick", json={"resume": True}).json()["sections"][0]["used_s"]
    assert used <= 43
    items = client.get(f"{P}/sessions/{sid}").json()["items"]
    later = next(i for i in items if i["section"] == "grammar_reading")
    r = client.post(f"{P}/sessions/{sid}/answers", json={"question_id": later["question_id"], "option_id": _opt(later, 1)})
    assert r.status_code == 409 and r.json()["error"]["code"] == "section_locked"
    s = client.post(f"{P}/sessions/{sid}/next-section").json()
    assert s["timer"]["current"] == 1 and s["timer"]["sections"][0]["status"] == "done"
    assert client.post(f"{P}/sessions/{sid}/answers",
                       json={"question_id": later["question_id"], "option_id": _opt(later, 1)}).status_code == 200
    # bagian terakhir habis waktunya: ujian dikumpulkan otomatis
    st = db.get(ExamSession, uuid.UUID(sid))
    tm = dict(st.config["timer"])
    secs = [dict(x) for x in tm["sections"]]
    secs[1]["used_s"] = secs[1]["limit_s"] - 1
    tm["sections"] = secs
    st.config = {**st.config, "timer": tm}
    db.commit()
    _rewind(db, sid, 5)
    t = client.post(f"{P}/sessions/{sid}/tick", json={}).json()
    assert t["status"] == "expired"
    s = client.get(f"{P}/sessions/{sid}").json()
    assert s["estimated_result"]["level"] == 3 and s["items"][0]["revealed"] is True


def test_mock_analysis_uses_ai_after_submit(client, mock_ai):
    register(client)
    f = _folder(client, "N2", 2)
    _bank(client, f, 3)
    s = client.post(f"{P}/mock", json={"level": 2, "folder_ids": [f]}).json()
    assert client.post(f"{P}/sessions/{s['id']}/analysis").status_code == 409  # belum selesai
    client.post(f"{P}/sessions/{s['id']}/submit")
    r = client.post(f"{P}/sessions/{s['id']}/analysis")
    assert r.status_code == 200, r.text
    ai = r.json()["estimated_result"]["ai"]
    assert ai["summary"] and ai["recommendations"] and ai["model"] == "mock-1"
    assert r.json()["estimated_result"]["verdict"]  # skor dan status tidak diubah AI


def test_mock_needs_enough_questions_and_document_source(client):
    register(client)
    f = _folder(client, "N1", 1)
    _make(client, 3, folder_id=f)
    r = client.post(f"{P}/mock", json={"level": 1})
    assert r.status_code == 422 and r.json()["error"]["code"] == "not_enough_questions"
    r = client.post(f"{P}/mock", json={"level": 1, "source": "document"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "document_required"


def test_session_isolation(client):
    register(client)
    _make(client, 1)
    s = client.post(f"{P}/sessions", json={"mode": "random", "count": 1}).json()
    client.cookies.clear()
    register(client, email="b@example.com")
    assert client.get(f"{P}/sessions/{s['id']}").status_code == 404
    assert client.get(f"{P}/sessions").json() == []


def test_practice_level_filter_count_and_recommend(client):
    register(client)
    n1 = _folder(client, "N1 bank", level=1)
    n3 = _folder(client, "N3 bank", level=3)
    _make(client, 3, "grammar", folder_id=n1)
    _make(client, 2, "kanji", folder_id=n3)
    loose = _make(client, 2, "vocabulary")  # tanpa folder: tidak punya level
    a = client.get(f"{P}/availability").json()
    assert a["by_level"] == {"1": 3, "3": 2} and a["unleveled"] == 2 and a["total"] == 7

    def count(**kw):
        body = {"mode": kw.pop("mode", "learning"), "count": 10, "filters": kw}
        r = client.post(f"{P}/count", json=body)
        assert r.status_code == 200, r.text
        return r.json()["matching"]

    assert count() == 7 and count(level=1) == 3 and count(level=3) == 2 and count(level=2) == 0
    assert count(level=1, categories=["kanji"]) == 0 and count(difficulty=[3]) == 7 and count(mode="review") == 0

    r = client.post(f"{P}/sessions", json={"mode": "random", "count": 10, "filters": {"level": 1}})
    assert r.status_code == 201 and r.json()["total_questions"] == 3
    assert client.post(f"{P}/sessions", json={"mode": "random", "filters": {"level": 2}}).status_code == 422

    # Jawab salah satu soal tanpa level, lalu rekomendasi harus menaruhnya paling depan
    s = client.post(f"{P}/sessions", json={"mode": "learning", "count": 10, "filters": {"categories": ["vocabulary"]}}).json()
    item = next(i for i in s["items"] if i["question_id"] == loose[0])
    r = client.post(f"{P}/sessions/{s['id']}/answers", json={"question_id": loose[0], "option_id": _opt(item, 4)})
    assert r.status_code == 200, r.text
    rec = client.post(f"{P}/sessions", json={"mode": "random", "count": 1, "recommend": True}).json()
    assert rec["items"][0]["question_id"] == loose[0] and "rekomendasi" in rec["title"]
