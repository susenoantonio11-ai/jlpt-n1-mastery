"""API materi Choukai: dari audio + transkrip yang sudah ada menjadi struktur Mondai/soal, koreksi, publish."""
import uuid

import pytest

from app.core.config import get_settings
from app.services import storage as storage_mod
from tests.conftest import register_admin as register
from tests.test_choukai_structure import TEMPLATE, build_exam

MP3 = b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\x00" * 2000
N1_2015 = {"code": "jlpt-n1-listening-2015", "title": "JLPT N1 Listening 2015", "jlpt_level": 1, "source_year": 2015,
           "sections": [{"mondai": s.mondai, "question_count": s.question_count,
                         "option_count": 3 if s.mondai == 4 else 4} for s in TEMPLATE.sections]}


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
    r = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False})
    assert r.status_code == 201, r.text
    exam = r.json()
    assert exam["status"] == "ready" and exam["detected_questions"] == 36 and exam["review_count"] == 0
    assert [len(s["questions"]) for s in exam["sections"]] == [6, 7, 6, 14, 3]
    # Pilihan mengikuti template: Mondai 4 (即時応答) hanya 1–3
    assert {q["option_count"] for q in exam["sections"][3]["questions"]} == {3}
    assert {q["option_count"] for q in exam["sections"][0]["questions"]} == {4}
    q21 = exam["sections"][1]["questions"][0]
    assert q21["question_number"] == 1 and q21["audio_start"] == pytest.approx(truth[(2, 1)] - 1.5, abs=0.01)  # lead-in 1,5 detik
    assert exam["total_duration"] == pytest.approx(segs[-1]["end_time"] + 5)
    # satu audio = satu materi
    again = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False})
    assert again.status_code == 409
    assert [e["id"] for e in client.get("/api/v1/choukai/exams").json()] == [exam["id"]]
    pub = client.post(f"/api/v1/choukai/exams/{exam['id']}/publish")
    assert pub.status_code == 200 and pub.json()["status"] == "published"
    # materi yang dipublish dikunci dari deteksi ulang dan koreksi
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/detect", json={}).status_code == 409
    assert client.patch(f"/api/v1/choukai/questions/{q21['id']}",
                        json={"audio_start": 1.0, "audio_end": 9.0}).status_code == 409
    assert client.patch(f"/api/v1/choukai/questions/{q21['id']}", json={"explanation": "x"}).status_code == 200
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/unpublish").json()["status"] == "ready"


def test_missing_marker_needs_review_until_corrected(client, local_storage, db):
    register(client)
    tpl = _template(client)
    segs, truth = build_exam(skip={(1, 3)})
    media = _audio_with_transcript(client, db, segs)
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False}).json()
    assert exam["status"] == "needs_review" and exam["detected_questions"] == 35
    assert any(a["code"] == "question_missing" for a in exam["anomalies"])
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/publish").status_code == 409
    # Terima semua tinjauan: soal yang hilang tetap menahan materi
    acc = client.post(f"/api/v1/choukai/exams/{exam['id']}/accept-review").json()
    assert acc["status"] == "needs_review" and acc["review_count"] == 1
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
    # Tanpa transkrip: materi dibuat dalam status "processing" dan transkripsi diantrekan otomatis
    pending = client.post("/api/v1/choukai/exams", json={"media_id": raw["id"], "template_id": tpl["id"]})
    assert pending.status_code == 201 and pending.json()["status"] == "processing"
    assert pending.json()["processing_stage"] == "queued"
    assert client.get(f"/api/v1/choukai/exams/{pending.json()['id']}/learning").json()["error"]["code"] == \
        "choukai_processing"
    segs, _ = build_exam()
    media = _audio_with_transcript(client, db, segs, "b.mp3")
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False}).json()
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
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False}).json()
    qid = exam["sections"][0]["questions"][0]["id"]
    client.cookies.clear()
    register(client, email="other@example.com")
    assert client.get(f"/api/v1/choukai/exams/{exam['id']}").status_code == 404
    assert client.patch(f"/api/v1/choukai/questions/{qid}", json={"explanation": "x"}).status_code == 404
    assert client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False}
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
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False}).json()
    learn = client.get(f"/api/v1/choukai/exams/{exam['id']}/learning").json()
    assert len(learn["questions"]) == 36
    q = learn["questions"][0]
    assert q["mondai_number"] == 1 and q["question_number"] == 1
    assert [s["text"] for s in q["segments"]][0] == "1番"
    assert all(q["audio_start"] - 0.05 <= s["start_time"] < q["audio_end"] for s in q["segments"])
    # Exam Mode: tanpa transkrip, kunci, pembahasan
    view = client.get(f"/api/v1/choukai/exams/{exam['id']}/exam").json()
    assert len(view["questions"]) == 36 and view["time_limit_seconds"] >= 60
    # Lembar soal boleh memuat instruksi dan teks pilihan, tetapi tidak pernah kunci, transkrip, atau pembahasan
    assert set(view["questions"][0]) == {"id", "mondai_number", "question_number", "sub_number", "audio_start",
                                         "audio_end", "option_count", "form_type", "instruction", "question_text",
                                         "options"}
    first, second = exam["sections"][0]["questions"][:2]
    client.patch(f"/api/v1/choukai/questions/{first['id']}", json={"correct_option": 2, "answer_source": "verified"})
    client.patch(f"/api/v1/choukai/questions/{second['id']}", json={"correct_option": 3, "answer_source": "verified"})
    # Sesi Exam Mode tersimpan di database
    att = client.post(f"/api/v1/choukai/exams/{exam['id']}/attempts", json={"mode": "exam"})
    assert att.status_code == 200, att.text
    att = att.json()
    assert att["status"] == "in_progress" and att["deadline_at"] and att["result"] is None
    q6 = view["questions"][5]["id"]
    r = client.patch(f"/api/v1/choukai/attempts/{att['id']}", json={
        "responses": [{"question_id": first["id"], "selected_option": 2},
                      {"question_id": second["id"], "selected_option": 1, "is_marked": True},
                      {"question_id": q6, "selected_option": 4}],
        "current_question_id": q6})
    assert r.status_code == 200, r.text
    assert r.json()["answered"] == 3 and r.json()["result"] is None      # kunci belum dibocorkan
    # Ubah jawaban dan hapus tanda; "lanjutkan" mengembalikan sesi yang sama dengan semua jawaban
    client.patch(f"/api/v1/choukai/attempts/{att['id']}",
                 json={"responses": [{"question_id": second["id"], "is_marked": False}]})
    again = client.post(f"/api/v1/choukai/exams/{exam['id']}/attempts", json={"mode": "exam"}).json()
    assert again["id"] == att["id"] and again["current_question_id"] == q6
    saved = {x["question_id"]: x for x in again["responses"]}
    assert saved[second["id"]]["selected_option"] == 1 and saved[second["id"]]["is_marked"] is False
    assert client.patch(f"/api/v1/choukai/attempts/{att['id']}", json={
        "responses": [{"question_id": first["id"], "selected_option": 9}]}).status_code == 422
    r = client.post(f"/api/v1/choukai/attempts/{att['id']}/submit")
    assert r.status_code == 200, r.text
    done = r.json()
    sc = done["result"]
    assert done["status"] == "submitted" and done["correct"] == 1 and done["accuracy"] == 0.5
    assert sc["total"] == 36 and sc["answered"] == 3 and sc["correct"] == 1 and sc["with_key"] == 2
    results = {x["id"]: x["result"] for x in sc["questions"]}
    assert results[first["id"]] == "correct" and results[second["id"]] == "wrong"
    assert results[q6] == "no_key"
    # Setelah dikumpulkan: terkunci, tampil di riwayat, sesi baru dimulai bila dibuka lagi
    assert client.patch(f"/api/v1/choukai/attempts/{att['id']}", json={
        "responses": [{"question_id": first["id"], "selected_option": 1}]}).status_code == 409
    hist = client.get(f"/api/v1/choukai/exams/{exam['id']}/attempts").json()
    assert [h["id"] for h in hist] == [att["id"]]
    assert client.get(f"/api/v1/choukai/attempts/{att['id']}").json()["result"]["correct"] == 1
    item = next(x for x in client.get("/api/v1/choukai/exams").json() if x["id"] == exam["id"])
    assert item["exam_attempts"] == 1 and item["last_exam_accuracy"] == 0.5 and not item["exam_in_progress"]
    fresh = client.post(f"/api/v1/choukai/exams/{exam['id']}/attempts", json={"mode": "exam"}).json()
    assert fresh["id"] != att["id"] and fresh["responses"] == []
    assert next(x for x in client.get("/api/v1/choukai/exams").json() if x["id"] == exam["id"])["exam_in_progress"]
    # Hasil lama tetap utuh walau kunci diubah kemudian
    client.patch(f"/api/v1/choukai/questions/{second['id']}", json={"correct_option": 1})
    assert client.get(f"/api/v1/choukai/attempts/{att['id']}").json()["correct"] == 1


def test_learning_attempt_and_time_up(client, local_storage, db):
    from datetime import timedelta

    from app.models.choukai import ChoukaiAttempt

    register(client)
    tpl = _template(client)
    segs, _ = build_exam()
    media = _audio_with_transcript(client, db, segs)
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False}).json()
    qid = exam["sections"][0]["questions"][0]["id"]
    # Learning Mode: tanpa batas waktu, sesi terpisah dari Exam Mode
    learn = client.post(f"/api/v1/choukai/exams/{exam['id']}/attempts", json={"mode": "learning"}).json()
    assert learn["deadline_at"] is None
    client.patch(f"/api/v1/choukai/attempts/{learn['id']}",
                 json={"responses": [{"question_id": qid, "selected_option": 3}], "current_question_id": qid})
    ex = client.post(f"/api/v1/choukai/exams/{exam['id']}/attempts", json={"mode": "exam"}).json()
    assert ex["id"] != learn["id"]
    client.patch(f"/api/v1/choukai/attempts/{ex['id']}", json={"responses": [{"question_id": qid, "selected_option": 2}]})
    # Waktu habis: jawaban berikutnya ditolak dan jawaban tersimpan dinilai otomatis
    a = db.get(ChoukaiAttempt, uuid.UUID(ex["id"]))
    a.deadline_at = a.started_at - timedelta(minutes=5)
    db.commit()
    r = client.patch(f"/api/v1/choukai/attempts/{ex['id']}",
                     json={"responses": [{"question_id": qid, "selected_option": 1}]})
    assert r.status_code == 409 and r.json()["error"]["code"] == "choukai_time_up"
    got = client.get(f"/api/v1/choukai/attempts/{ex['id']}").json()
    assert got["status"] == "submitted" and got["answered"] == 1
    assert got["result"]["questions"][0]["selected"] == 2
    # Sesi Learning tetap berjalan dan bisa dilanjutkan
    cont = client.post(f"/api/v1/choukai/exams/{exam['id']}/attempts", json={"mode": "learning"}).json()
    assert cont["id"] == learn["id"] and cont["responses"][0]["selected_option"] == 3
    # Mulai ulang: sesi lama dikumpulkan, sesi baru kosong
    new = client.post(f"/api/v1/choukai/exams/{exam['id']}/attempts",
                      json={"mode": "learning", "restart": True}).json()
    assert new["id"] != learn["id"] and new["responses"] == []
    # User lain tidak bisa membaca atau mengubah sesi ini
    client.post("/api/v1/auth/logout")
    register(client, email="other@example.com")
    assert client.get(f"/api/v1/choukai/attempts/{new['id']}").status_code == 404
    assert client.patch(f"/api/v1/choukai/attempts/{new['id']}", json={}).status_code == 404


def test_exam_mode_blocked_until_structure_complete(client, local_storage, db):
    register(client)
    tpl = _template(client)
    segs, _ = build_exam(skip={(4, 9)})
    media = _audio_with_transcript(client, db, segs)
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False}).json()
    assert client.get(f"/api/v1/choukai/exams/{exam['id']}/exam").status_code == 409
    assert client.get(f"/api/v1/choukai/exams/{exam['id']}/learning").status_code == 200


def test_publish_to_question_bank_and_practice_listening(client, local_storage, db):
    register(client)
    tpl = _template(client)
    segs, _ = build_exam()
    media = _audio_with_transcript(client, db, segs)
    exam = client.post("/api/v1/choukai/exams", json={"media_id": media["id"], "template_id": tpl["id"], "auto_publish": False}).json()
    first, second = exam["sections"][0]["questions"][:2]
    client.patch(f"/api/v1/choukai/questions/{first['id']}", json={"correct_option": 2, "answer_source": "verified"})
    client.patch(f"/api/v1/choukai/questions/{second['id']}", json={"correct_option": 3})   # ai_suggested
    # Belum dipublish: Practice Center menjelaskan kenapa Listening kosong
    av = client.get("/api/v1/practice/availability").json()
    assert av["by_category"].get("listening", 0) == 0 and av["choukai_unpublished"] == 1
    folder = client.post("/api/v1/media/folders", json={"name": "Choukai N1 2015", "jlpt_level": 1}).json()
    r = client.post(f"/api/v1/choukai/exams/{exam['id']}/publish", json={"question_bank_folder_id": folder["id"]})
    assert r.status_code == 200, r.text
    pub = r.json()
    assert pub["status"] == "published" and pub["question_bank_folder_id"] == folder["id"]
    assert pub["question_bank_count"] == 36 and pub["question_bank_keyed"] == 2
    # Publish ulang tidak menggandakan soal
    client.post(f"/api/v1/choukai/exams/{exam['id']}/unpublish")
    assert client.post(f"/api/v1/choukai/exams/{exam['id']}/publish").json()["question_bank_count"] == 36
    from app.models import Question
    rows = db.query(Question).filter(Question.audio_asset_id == uuid.UUID(media["id"])).all()
    assert len(rows) == 36 and all(q.folder_id == uuid.UUID(folder["id"]) for q in rows)
    q1 = next(q for q in rows if q.choukai_question_id == uuid.UUID(first["id"]))
    assert q1.category == "listening" and q1.audio_start_ms == round(first["audio_start"] * 1000)
    assert q1.audio_end_ms == round(first["audio_end"] * 1000) and q1.passage_ja.startswith("1番")
    assert [o.text_ja for o in q1.options] == ["1", "2", "3", "4"] and q1.options[1].is_correct
    # Practice Center: hanya kunci terverifikasi, kecuali kunci AI diizinkan
    av = client.get("/api/v1/practice/availability").json()
    assert av["by_category"]["listening"] == 1 and av["listening_without_key"] == 35
    assert av["by_level"]["1"] == 1 and av["choukai_unpublished"] == 0
    body = {"mode": "exam", "count": 5, "filters": {"categories": ["listening"], "level": 1}}
    assert client.post("/api/v1/practice/count", json=body).json()["matching"] == 1
    body["filters"]["include_unverified_keys"] = True
    assert client.post("/api/v1/practice/count", json=body).json()["matching"] == 2
    s = client.post("/api/v1/practice/sessions", json=body)
    assert s.status_code == 201, s.text
    items = s.json()["items"]
    assert len(items) == 2 and all(i["audio_start_ms"] is not None and i["audio_end_ms"] for i in items)
    assert all(i["passage_ja"] is None and i["transcript_ja"] is None for i in items)   # skrip disembunyikan
    # Unpublish dan hapus materi menarik soal dari Question Bank, audio tetap ada
    client.post(f"/api/v1/choukai/exams/{exam['id']}/unpublish")
    assert client.get("/api/v1/practice/availability").json()["by_category"].get("listening", 0) == 0
    client.post(f"/api/v1/choukai/exams/{exam['id']}/publish")
    assert client.delete(f"/api/v1/choukai/exams/{exam['id']}").status_code == 204
    assert client.get("/api/v1/practice/availability").json()["by_category"].get("listening", 0) == 0
    assert client.get(f"/api/v1/media/assets/{media['id']}").status_code == 200


def test_upload_runs_full_pipeline_automatically(client, local_storage, db):
    """Upload audio utuh ke folder -> transkripsi otomatis -> deteksi -> soal Listening di folder yang sama."""
    from app.models import TranscriptionJob
    from app.worker.jobs import save_result
    register(client)
    _template(client)       # di produksi: template sistem N1 dari migrasi
    folder = client.post("/api/v1/media/folders", json={"name": "2015", "jlpt_level": 1}).json()
    # Audio pendek tidak ikut alur otomatis
    short = client.post("/api/v1/media/assets/upload", files={"file": ("pendek.mp3", MP3)},
                        data={"folder_id": folder["id"], "duration_seconds": "40"}).json()
    segs, _ = build_exam()                    # ~29 menit, 36 soal
    duration = segs[-1]["end_time"] + 5
    assert duration >= 15 * 60
    r = client.post("/api/v1/media/assets/upload", files={"file": ("2015-12.mp3", MP3)},
                    data={"folder_id": folder["id"], "duration_seconds": str(duration)})
    assert r.status_code == 201, r.text
    media = r.json()
    exams = client.get("/api/v1/choukai/exams").json()
    assert [e["media_id"] for e in exams] == [media["id"]] and exams[0]["status"] == "processing"
    assert exams[0]["question_bank_folder_id"] == folder["id"]
    jobs = client.get(f"/api/v1/media/transcriptions?media_id={media['id']}").json()
    assert len(jobs) == 1 and jobs[0]["language"] == "ja"
    # Worker selesai -> deteksi dan publish otomatis (struktur lengkap)
    save_result(db, db.get(TranscriptionJob, uuid.UUID(jobs[0]["id"])),
                [dict(x, sequence_number=i, language="ja") for i, x in enumerate(segs)], [], {"duration": duration}, {})
    exam = client.get(f"/api/v1/choukai/exams/{exams[0]['id']}").json()
    assert exam["status"] == "published" and exam["question_bank_count"] == 36 and exam["question_bank_keyed"] == 0
    bank = client.get(f"/api/v1/questions?folder_id={folder['id']}&category=listening").json()
    assert bank["total"] == 36
    # Belum ada kunci: Practice Center menjelaskan alasannya
    av = client.get("/api/v1/practice/availability").json()
    assert av["by_category"].get("listening", 0) == 0 and av["listening_without_key"] == 36
    # Isi kunci resmi sekaligus -> langsung bisa dipakai Practice Center
    ids = [q["id"] for s in exam["sections"] for q in s["questions"]]
    r = client.put(f"/api/v1/choukai/exams/{exam['id']}/keys", json={"keys": {i: 1 + k % 3 for k, i in enumerate(ids)}})
    assert r.status_code == 200, r.text
    assert r.json()["question_bank_keyed"] == 36
    av = client.get("/api/v1/practice/availability").json()
    assert av["by_category"]["listening"] == 36 and av["by_level"]["1"] == 36
    # Audio lama (sebelum fitur ini) didaftarkan lewat enroll; audio pendek tetap dilewati
    # Hapus materi lalu daftar ulang: semua soal Question Bank terhubung lagi, tidak ada yang yatim/ganda
    assert client.delete(f"/api/v1/choukai/exams/{exam['id']}").status_code == 204
    again = [e for e in client.post("/api/v1/choukai/enroll").json() if e["media_id"] == media["id"]][0]
    assert again["question_bank_count"] == 36
    assert client.get(f"/api/v1/questions?folder_id={folder['id']}&category=listening").json()["total"] == 36
    assert [e["media_id"] for e in client.post("/api/v1/choukai/enroll").json()] == [media["id"]]
    assert short["id"] not in [e["media_id"] for e in client.get("/api/v1/choukai/exams").json()]
