"""API materi Choukai: dari audio + transkrip yang sudah ada menjadi struktur Mondai/soal, koreksi, publish."""
import uuid

import pytest

from app.core.config import get_settings
from app.services import storage as storage_mod
from tests.conftest import register
from tests.test_choukai_structure import TEMPLATE, build_exam

MP3 = b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\x00" * 2000
N1_2015 = {"code": "jlpt-n1-listening-2015", "title": "JLPT N1 Listening 2015", "jlpt_level": 1, "source_year": 2015,
           "sections": [{"mondai": s.mondai, "question_count": s.question_count} for s in TEMPLATE.sections]}


@pytest.fixture
def local_storage(tmp_path, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "storage_backend", "local")
    monkeypatch.setattr(s, "storage_local_dir", str(tmp_path / "storage"))
    storage_mod._cache.clear()
    yield tmp_path
    storage_mod._cache.clear()


def _audio_with_transcript(client, db, segments, name="n1-2015.mp3"):
    from app.models import TranscriptionJob
    from app.worker.jobs import save_result
    r = client.post("/api/v1/media/assets/upload", files={"file": (name, MP3)})
    assert r.status_code == 201, r.text
    media = r.json()
    job = client.post("/api/v1/media/transcriptions", json={"media_id": media["id"], "language": "ja"}).json()
    segs = [dict(s, sequence_number=i, language="ja") for i, s in enumerate(segments)]
    save_result(db, db.get(TranscriptionJob, uuid.UUID(job["id"])), segs, [],
                {"duration": segments[-1]["end_time"] + 5}, {})
    return media


def _template(client):
    r = client.post("/api/v1/choukai/templates", json=N1_2015)
    assert r.status_code == 201, r.text
    return r.json()


def test_create_exam_detects_structure_and_publishes(client, local_storage, db):
    register(client)
    tpl = _template(client)
    assert tpl["total_questions"] == 36 and not tpl["is_system"]
    segs, truth = build_exam()
    media = _audio_with_transcript(client, db, segs)
    r = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"]})
    assert r.status_code == 201, r.text
    exam = r.json()
    assert exam["status"] == "ready" and exam["detected_questions"] == 36 and exam["review_count"] == 0
    assert [len(s["questions"]) for s in exam["sections"]] == [6, 7, 6, 14, 3]
    q21 = exam["sections"][1]["questions"][0]
    assert q21["question_number"] == 1 and q21["audio_start"] == pytest.approx(truth[(2, 1)], abs=0.01)
    assert exam["total_duration"] == pytest.approx(segs[-1]["end_time"] + 5)
    # satu audio = satu materi
    again = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"]})
    assert again.status_code == 409
    assert [e["id"] for e in client.get("/api/v1/choukai/exams").json()] == [exam["id"]]
    pub = client.post(f"/api/v1/choukai/exams/{exam['id']}/publish")
    assert pub.status_code == 200 and pub.json()["status"] == "published"
    # materi yang dipublish dikunci dari deteksi ulang dan koreksi
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/detect", json={}).status_code == 409
    assert client.patch(f"/api/v1/choukai/questions/{q21['id']}", json={"explanation": "x"}).status_code == 409
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/unpublish").json()["status"] == "ready"


def test_missing_marker_needs_review_until_corrected(client, local_storage, db):
    register(client)
    tpl = _template(client)
    segs, truth = build_exam(skip={(1, 3)})
    media = _audio_with_transcript(client, db, segs)
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"]}).json()
    assert exam["status"] == "needs_review" and exam["detected_questions"] == 35
    assert any(a["code"] == "question_missing" for a in exam["anomalies"])
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/publish").status_code == 409
    qs = exam["sections"][0]["questions"]
    missing, before = qs[2], qs[1]
    assert missing["status"] == "missing" and before["needs_review"]
    # klip tidak sah ditolak
    bad = client.patch(f"/api/v1/choukai/questions/{missing['id']}", json={"audio_start": 50, "audio_end": 40})
    assert bad.status_code == 422
    # koreksi manual: soal 2 dipendekkan, soal 3 diisi
    r = client.patch(f"/api/v1/choukai/questions/{before['id']}",
                     json={"audio_start": before["audio_start"], "audio_end": truth[(1, 3)]})
    assert r.status_code == 200 and r.json()["status"] == "corrected" and not r.json()["needs_review"]
    r = client.patch(f"/api/v1/choukai/questions/{missing['id']}",
                     json={"audio_start": truth[(1, 3)], "audio_end": qs[3]["marker_start"], "correct_option": 2})
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "corrected" and body["correct_option"] == 2
    assert body["answer_source"] == "ai_suggested"          # kunci tanpa sumber tidak dianggap resmi
    exam = client.get(f"/api/v1/choukai/exams/{exam['id']}").json()
    assert exam["status"] == "ready" and exam["detected_questions"] == 36
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/publish").status_code == 200


def test_redetect_with_other_template_and_requires_transcript(client, local_storage, db):
    register(client)
    tpl = _template(client)
    r = client.post("/api/v1/media/assets/upload", files={"file": ("raw.mp3", MP3)})
    raw = r.json()
    assert client.post("/api/v1/choukai/exams", json={"media_id": raw["id"], "template_id": tpl["id"]}
                       ).json()["error"]["code"] == "transcript_required"
    segs, _ = build_exam()
    media = _audio_with_transcript(client, db, segs, "b.mp3")
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"]}).json()
    small = client.post("/api/v1/choukai/templates", json={
        "code": "dua-mondai", "title": "Dua Mondai", "sections": [{"mondai": 1, "question_count": 6},
                                                                  {"mondai": 2, "question_count": 7}]}).json()
    re = client.post(f"/api/v1/choukai/exams/{exam['id']}/detect", json={"template_id": small["id"]})
    assert re.status_code == 200, re.text
    assert re.json()["total_questions"] == 13 and len(re.json()["sections"]) == 2
    assert re.json()["status"] == "needs_review"            # 問題3 dst di luar template
    # duplikat kode template ditolak, template tidak sah ditolak
    assert client.post("/api/v1/choukai/templates", json=N1_2015).status_code == 409
    bad = dict(N1_2015, code="urutan-salah", sections=[{"mondai": 2, "question_count": 3},
                                                        {"mondai": 1, "question_count": 3}])
    assert client.post("/api/v1/choukai/templates", json=bad).status_code == 422


def test_authorization_and_delete_keeps_media(client, local_storage, db):
    register(client)
    tpl = _template(client)
    segs, _ = build_exam()
    media = _audio_with_transcript(client, db, segs)
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"]}).json()
    qid = exam["sections"][0]["questions"][0]["id"]
    client.cookies.clear()
    register(client, email="other@example.com")
    assert client.get(f"/api/v1/choukai/exams/{exam['id']}").status_code == 404
    assert client.patch(f"/api/v1/choukai/questions/{qid}", json={"explanation": "x"}).status_code == 404
    assert client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"]}
                       ).status_code == 404
    assert all(t["id"] != tpl["id"] for t in client.get("/api/v1/choukai/templates").json())
    client.cookies.clear()
    client.post("/api/v1/auth/login", json={"email": "user@example.com", "password": "Password123"})
    assert client.delete(f"/api/v1/choukai/exams/{exam['id']}").status_code == 204
    assert client.get(f"/api/v1/choukai/exams/{exam['id']}").status_code == 404
    assert client.get(f"/api/v1/media/assets/{media['id']}").status_code == 200   # audio tetap ada


def test_learning_exam_views_and_score(client, local_storage, db):
    register(client)
    tpl = _template(client)
    segs, truth = build_exam()
    media = _audio_with_transcript(client, db, segs)
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"]}).json()
    learn = client.get(f"/api/v1/choukai/exams/{exam['id']}/learning").json()
    assert len(learn["questions"]) == 36
    q = learn["questions"][0]
    assert q["mondai_number"] == 1 and q["question_number"] == 1
    assert [s["text"] for s in q["segments"]][0] == "1番"
    assert all(q["audio_start"] - 0.05 <= s["start_time"] < q["audio_end"] for s in q["segments"])
    # Exam Mode: tanpa transkrip, kunci, pembahasan
    view = client.get(f"/api/v1/choukai/exams/{exam['id']}/exam").json()
    assert len(view["questions"]) == 36 and view["time_limit_seconds"] >= 60
    assert set(view["questions"][0]) == {"id", "mondai_number", "question_number", "audio_start", "audio_end",
                                         "option_count"}
    first, second = exam["sections"][0]["questions"][:2]
    client.patch(f"/api/v1/choukai/questions/{first['id']}", json={"correct_option": 2, "answer_source": "verified"})
    client.patch(f"/api/v1/choukai/questions/{second['id']}", json={"correct_option": 3, "answer_source": "verified"})
    r = client.post(f"/api/v1/choukai/exams/{exam['id']}/score",
                    json={"answers": {first["id"]: 2, second["id"]: 1, view["questions"][5]["id"]: 4}})
    assert r.status_code == 200, r.text
    sc = r.json()
    assert sc["total"] == 36 and sc["answered"] == 3 and sc["correct"] == 1 and sc["with_key"] == 2
    assert sc["accuracy"] == 0.5
    results = {x["id"]: x["result"] for x in sc["questions"]}
    assert results[first["id"]] == "correct" and results[second["id"]] == "wrong"
    assert results[view["questions"][5]["id"]] == "no_key"
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/score",
                       json={"answers": {first["id"]: 9}}).status_code == 422


def test_exam_mode_blocked_until_structure_complete(client, local_storage, db):
    register(client)
    tpl = _template(client)
    segs, _ = build_exam(skip={(4, 9)})
    media = _audio_with_transcript(client, db, segs)
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"]}).json()
    assert client.get(f"/api/v1/choukai/exams/{exam['id']}/exam").status_code == 409
    assert client.get(f"/api/v1/choukai/exams/{exam['id']}/learning").status_code == 200
