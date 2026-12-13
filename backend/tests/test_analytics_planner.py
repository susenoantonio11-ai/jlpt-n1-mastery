"""Phase 6: Analytics dan Study Planner."""
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from app.models.enums import Category
from app.services.planner_service import _rotation
from tests.conftest import register
from tests.test_practice import _make, _opt

P = "/api/v1/practice"


def _today() -> date:
    return datetime.now(UTC).astimezone(ZoneInfo("Asia/Jakarta")).date()


def _answer_session(client, wrong_qid=None, mode="learning", count=10):
    # Urutan soal di sesi acak, jadi soal yang dijawab salah dipilih lewat id agar test deterministik
    s = client.post(f"{P}/sessions", json={"mode": mode, "count": count}).json()
    for it in s["items"]:
        s = client.post(f"{P}/sessions/{s['id']}/answers",
                        json={"question_id": it["question_id"], "option_id": _opt(it, 2 if it["question_id"] == wrong_qid else 1),
                              "time_spent_ms": 8000}).json()
    return s


def test_analytics_empty(client):
    register(client)
    r = client.get("/api/v1/analytics")
    assert r.status_code == 200, r.text
    a = r.json()
    assert a["range_days"] == 30 and len(a["daily"]) == 30
    assert a["total_answered"] == 0 and a["accuracy_pct"] is None
    assert a["insights_status"] == "insufficient_data" and a["insights"] == []
    assert len(a["categories"]) == 5 and len(a["difficulties"]) == 5
    assert len(a["srs"]["forecast"]) == 14
    assert client.get("/api/v1/analytics?range_days=3").status_code == 422


def test_analytics_counts_answers(client):
    register(client)
    ids = _make(client, 3, category="grammar")
    _answer_session(client, ids[0])
    _answer_session(client, ids[0])  # tiap soal dijawab dua kali, ids[0] salah dua kali
    a = client.get("/api/v1/analytics?range_days=7").json()
    assert a["total_answered"] == 6 and a["total_correct"] == 4
    assert a["daily"][-1]["answered"] == 6 and a["active_days"] == 1
    g = next(c for c in a["categories"] if c["category"] == "grammar")
    assert g["answered"] == 6 and g["accuracy_pct"] == 66.7 and g["avg_time_s"] == 8.0
    assert sum(w["answered"] for w in a["weekly"]) == 6
    assert len(a["weak_questions"]) == 1 and a["weak_questions"][0]["attempts"] == 2
    assert a["srs"]["tracked"] == 3 and a["srs"]["due_now"] >= 0
    assert a["insights_status"] == "insufficient_data"  # 6 jawaban < 30


def test_rotation_proportional():
    seq = _rotation({Category.GRAMMAR: 2.0, Category.KANJI: 1.0}, 9)
    assert seq.count(Category.GRAMMAR) == 6 and seq.count(Category.KANJI) == 3


def test_planner_create_and_progress(client):
    register(client)
    assert client.get("/api/v1/planner").json()["plan"] is None
    today = _today()
    bad = client.post("/api/v1/planner/plans", json={"exam_date": today.isoformat()})
    assert bad.status_code == 422
    exam = today + timedelta(days=30)
    r = client.post("/api/v1/planner/plans", json={"exam_date": exam.isoformat(), "study_days": [0, 1, 2, 3, 4, 5, 6],
                                                   "daily_questions": 20, "mock_every_weeks": 1})
    assert r.status_code == 201, r.text
    p = r.json()
    assert p["plan"]["days_to_exam"] == 30 and p["plan"]["total_items"] > 30
    items = p["items"]
    assert all(i["kind"] in {"review", "kanji", "vocabulary", "grammar", "reading", "mock_exam"} for i in items)
    full = client.get(f"/api/v1/planner?start={today.isoformat()}&days=31").json()["items"]
    kinds = [i["kind"] for i in full]
    assert kinds.count("mock_exam") >= 4
    assert all(date.fromisoformat(i["scheduled_for"]) < exam for i in full)
    # minggu terakhir hanya review + mock penuh
    last_week = [i for i in full if date.fromisoformat(i["scheduled_for"]) >= exam - timedelta(days=7)]
    assert {i["kind"] for i in last_week} <= {"review", "mock_exam"}
    # pengaturan user ikut diperbarui
    me = client.get("/api/v1/users/me").json()
    assert me["settings"]["daily_question_target"] == 20

    # progres dihitung dari jawaban hari ini
    ids = _make(client, 3, category="grammar")
    _answer_session(client, ids[0])
    todays = [i for i in client.get(f"/api/v1/planner?start={today.isoformat()}&days=1").json()["items"]]
    cat_item = next((i for i in todays if i["kind"] == "grammar"), None)
    if cat_item:
        assert cat_item["progress"] == 3 and cat_item["done"] is False
    review = next(i for i in todays if i["kind"] == "review")
    assert review["href"].startswith("/practice?mode=review")
    assert client.patch(f"/api/v1/planner/items/{review['id']}", json={"completed": True}).status_code == 204
    review = next(i for i in client.get(f"/api/v1/planner?start={today.isoformat()}&days=1").json()["items"] if i["id"] == review["id"])
    assert review["done"] and review["manual_done"]

    # membuat rencana baru menonaktifkan yang lama, hapus rencana
    p2 = client.post("/api/v1/planner/plans", json={"exam_date": (today + timedelta(days=10)).isoformat()}).json()
    assert p2["plan"]["id"] != p["plan"]["id"]
    assert client.delete(f"/api/v1/planner/plans/{p2['plan']['id']}").status_code == 204
    assert client.get("/api/v1/planner").json()["plan"] is None


def test_planner_item_isolation(client):
    register(client)
    p = client.post("/api/v1/planner/plans", json={"exam_date": (_today() + timedelta(days=20)).isoformat(),
                                                   "study_days": [0, 1, 2, 3, 4, 5, 6]}).json()
    item = p["items"][0]
    client.post("/api/v1/auth/logout")
    register(client, email="other@example.com")
    assert client.patch(f"/api/v1/planner/items/{item['id']}", json={"completed": True}).status_code == 404
    assert client.delete(f"/api/v1/planner/plans/{p['plan']['id']}").status_code == 404


def test_planner_preview_times_settings_and_ics(client):
    register(client)
    today = _today()
    body = {"exam_date": (today + timedelta(days=40)).isoformat(), "study_days": [0, 1, 2, 3, 4, 5, 6],
            "jlpt_level": 3, "start_time": "07:30", "session_minutes": 30, "break_minutes": 5,
            "focus": ["vocabulary", "listening"], "reminder_minutes": 10}
    # Draf tidak menyimpan apa pun
    pv = client.post("/api/v1/planner/preview", json=body)
    assert pv.status_code == 200, pv.text
    d = pv.json()
    assert d["method"] == "rule_based" and d["title"].startswith("Menuju JLPT N3")
    assert set(d["weights"]) == {"vocabulary", "listening"}
    assert client.get("/api/v1/planner").json()["plan"] is None
    first_day = [i for i in d["items"] if i["scheduled_for"] == today.isoformat()]
    assert first_day[0]["kind"] == "review" and first_day[0]["start_at"].startswith(f"{today.isoformat()}T07:30")
    assert first_day[1]["start_at"][11:16] == "08:05"  # 30 menit + jeda 5
    assert all(not (a["end_at"] > b["start_at"]) for a, b in zip(first_day, first_day[1:]))  # tidak tumpang tindih
    assert client.post("/api/v1/planner/preview", json={**body, "start_time": "25:00"}).status_code == 422

    r = client.post("/api/v1/planner/plans", json=body).json()
    plan = r["plan"]
    assert plan["weekly_schedule"]["jlpt_level"] == 3 and len(r["today_items"]) >= 2
    s = r["summary"]
    assert s["sessions_done"] == 0 and s["week_total"] >= 2 and len(s["accuracy"]) == 5
    assert {k["kind"] for k in s["by_kind"]} >= {"review"}

    # Ubah jam mulai: semua sesi bergeser tanpa membuat ulang tugas
    assert client.patch(f"/api/v1/planner/plans/{plan['id']}", json={"start_time": "20:00", "session_minutes": 60}).status_code == 204
    r2 = client.get("/api/v1/planner").json()
    assert r2["today_items"][0]["start_at"][11:16] == "20:00" and r2["today_items"][0]["minutes"] == 60
    assert r2["plan"]["total_items"] == plan["total_items"]

    ics = client.get("/api/v1/planner/calendar.ics")
    assert ics.status_code == 200 and ics.headers["content-type"].startswith("text/calendar")
    text = ics.text
    assert text.startswith("BEGIN:VCALENDAR\r\n") and text.endswith("END:VCALENDAR\r\n")
    assert text.count("BEGIN:VEVENT") == text.count("BEGIN:VALARM") >= 2 and "TRIGGER:-PT10M" in text
    assert all(len(ln.encode()) <= 75 for ln in text.split("\r\n"))
    uid = f"UID:{r2['today_items'][0]['id']}@manabi-study-planner"
    assert uid in text and client.get("/api/v1/planner/calendar.ics").text.count(uid) == 1

    # Isolasi antar user
    client.post("/api/v1/auth/logout")
    register(client, email="other2@example.com")
    assert client.patch(f"/api/v1/planner/plans/{plan['id']}", json={"start_time": "06:00"}).status_code == 404
    assert client.get("/api/v1/planner/calendar.ics").status_code == 404
