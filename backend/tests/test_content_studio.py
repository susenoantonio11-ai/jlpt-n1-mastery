"""Content Studio (Resources Studio): RBAC admin, siklus konten, publish gate, paket multi-file, visibilitas learner."""
import uuid

from sqlalchemy import func, select

from app.models import AuditLog, TranscriptionJob
from app.models.enums import TranscriptionStatus
from app.models.learning_material import LearningMaterialAsset
from tests.conftest import promote, register
from tests.test_imports import _run, _upload as upload_doc, mock_ai  # noqa: F401
from tests.test_media import MP3, _upload as upload_media, local_storage  # noqa: F401

CS = "/api/v1/content-studio"
LM = "/api/v1/learning-materials"


def _admin(client, email="admin@example.com"):
    register(client, email=email)
    promote(email)


def _learner(client, email="learner@example.com"):
    client.post("/api/v1/auth/logout")
    register(client, email=email)


def _approve_keyed(client, job_id):
    items = client.get(f"/api/v1/imports/jobs/{job_id}/candidates").json()["items"]
    keyed = [c["id"] for c in items if c["number"] in ("1", "2")]
    rest = [c["id"] for c in items if c["id"] not in keyed]
    assert client.post("/api/v1/imports/candidates/approve", json={"ids": keyed}).status_code == 200
    if rest:
        assert client.post("/api/v1/imports/candidates/reject", json={"ids": rest}).status_code == 200


def test_learner_is_denied_every_admin_operation(client):
    register(client)  # learner biasa (default role)
    rid = uuid.uuid4()
    calls = [
        ("get", f"{CS}/items", None), ("get", f"{CS}/items/{rid}", None),
        ("patch", f"{CS}/items/{rid}", {"title": "x"}), ("post", f"{CS}/items/{rid}/publish", None),
        ("post", f"{CS}/items/{rid}/unpublish", None), ("post", f"{CS}/items/{rid}/archive", None),
        ("post", f"{CS}/items/{rid}/retry", None), ("get", f"{CS}/items/{rid}/file-options", None),
        ("post", f"{CS}/items/{rid}/files", {"source": "document", "file_id": str(rid), "role": "answer_key"}),
        ("delete", f"{CS}/items/{rid}/files/{rid}", None), ("get", f"{CS}/by-file/document/{rid}", None),
        # Pipeline lama yang kini admin-only
        ("post", "/api/v1/imports/documents/blob", {"pathname": "x", "filename": "a.pdf"}),
        ("post", f"/api/v1/imports/documents/{rid}/jobs", {"rights_confirmed": True}),
        ("post", f"/api/v1/imports/jobs/{rid}/step", None),
        ("post", "/api/v1/imports/candidates/approve", {"ids": [str(rid)]}),
        ("delete", f"/api/v1/imports/documents/{rid}", None),
        ("post", "/api/v1/uploads/presign", {"scope": "media", "filename": "a.mp3", "size_bytes": 10}),
        ("post", "/api/v1/media/assets/blob", {"pathname": "x", "filename": "a.mp3"}),
        ("delete", f"/api/v1/media/assets/{rid}", None),
        ("post", f"/api/v1/media/assets/{rid}/transcribe", None),
        ("post", "/api/v1/media/transcriptions", {"media_id": str(rid)}),
        ("post", f"/api/v1/media/transcriptions/{rid}/retry", None),
        ("post", "/api/v1/grammar/imports/jobs", {"document_id": str(rid)}),
        ("post", f"/api/v1/choukai/exams/{rid}/publish", None),
    ]
    for method, path, body in calls:
        kw = {"json": body} if body is not None else {}
        r = getattr(client, method)(path, **kw)
        assert r.status_code == 403, (method, path, r.status_code, r.text)
        assert r.json()["error"]["code"] == "admin_required"
    # Upload multipart juga ditolak sebelum file dibaca
    assert client.post("/api/v1/imports/documents", files={"file": ("a.txt", b"x")}).status_code == 403
    assert client.post("/api/v1/media/assets/upload", files={"file": ("a.mp3", MP3)}).status_code == 403
    # Tanpa login: 401
    client.post("/api/v1/auth/logout")
    assert client.get(f"{CS}/items").status_code == 401


def test_lifecycle_publish_gate_and_learner_visibility(client, mock_ai, db):
    _admin(client)
    doc = upload_doc(client).json()
    items = client.get(f"{CS}/items").json()
    assert items["total"] == 1 and items["items"][0]["stage"] == "uploaded"
    mid = items["items"][0]["id"]

    job = _run(client, doc["id"])
    d = client.get(f"{CS}/items/{mid}").json()
    # Worker/proses tidak pernah menerbitkan: masih draft, dan soal hasil ekstraksi menunggu review
    assert d["publish_status"] == "draft"
    review = next(c for c in d["checklist"] if c["id"] == "review")
    assert review["ok"] is False and review["blocking"] is True and d["can_publish"] is False
    assert d["jobs"][0]["kind"] == "extraction" and d["jobs"][0]["pending_review"] > 0
    r = client.post(f"{CS}/items/{mid}/publish")
    assert r.status_code == 422 and r.json()["error"]["code"] == "publish_gate"

    _approve_keyed(client, job["id"])
    r = client.patch(f"{CS}/items/{mid}", json={"title": "N2 Grammar Unit 04", "category": "grammar", "jlpt_level": 2,
                                                "language": "ja", "source_note": "Latihan internal"})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["title"] == "N2 Grammar Unit 04" and d["category_source"] == "admin" and d["stage"] == "ready_to_publish"
    assert d["can_publish"] is True and d["gradable_count"] == 2

    # Learner belum melihat apa pun sebelum publish
    _learner(client)
    assert client.get(LM).json()["total"] == 0
    assert client.get(f"{LM}/{mid}").status_code == 404
    assert client.get(f"/api/v1/imports/documents/{doc['id']}/file").status_code == 404

    client.post("/api/v1/auth/logout")
    client.post("/api/v1/auth/login", json={"email": "admin@example.com", "password": "Password123"})
    d = client.post(f"{CS}/items/{mid}/publish").json()
    assert d["stage"] == "published" and d["published_at"] and d["published_by_name"]
    assert client.post(f"{CS}/items/{mid}/publish").status_code == 200  # idempotent
    assert db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == "content.published")) == 1
    summary = client.get(f"{CS}/items").json()["summary"]
    assert summary == {"total": 1, "by_stage": {"published": 1}}

    # Learner: materi published terlihat, baca-saja, progres terpisah dari milik admin
    _learner(client, "learner2@example.com")
    lst = client.get(LM).json()
    assert lst["total"] == 1
    m = lst["items"][0]
    assert m["owned"] is False and m["title"] == "N2 Grammar Unit 04" and m["jlpt_level"] == 2
    assert m["category"] == "grammar" and m["publish_status"] == "published"
    assert client.patch(f"{LM}/{mid}", json={"jlpt_level": 1}).status_code == 403
    assert client.patch(f"{LM}/{mid}", json={"notes": "catatan learner"}).status_code == 200
    s = client.post(f"{LM}/{mid}/session", json={}).json()
    sess = client.get(f"/api/v1/practice/sessions/{s['session_id']}").json()
    assert sess["total_questions"] == 2
    assert client.get(f"/api/v1/imports/documents/{doc['id']}/file").status_code == 200
    # Operasi admin tetap 403 untuk learner
    assert client.post(f"{CS}/items/{mid}/unpublish").status_code == 403
    assert client.delete(f"/api/v1/imports/documents/{doc['id']}").status_code == 403

    # Admin: catatan admin tidak tertimpa catatan learner; unpublish menutup akses learner
    client.post("/api/v1/auth/logout")
    client.post("/api/v1/auth/login", json={"email": "admin@example.com", "password": "Password123"})
    assert client.get(f"{LM}/{mid}").json()["notes"] is None
    r = client.delete(f"/api/v1/imports/documents/{doc['id']}")
    assert r.status_code == 409 and r.json()["error"]["code"] == "file_in_use"
    assert client.post(f"{CS}/items/{mid}/unpublish").json()["stage"] == "unpublished"
    client.post("/api/v1/auth/logout")
    client.post("/api/v1/auth/login", json={"email": "learner2@example.com", "password": "Password123"})
    assert client.get(LM).json()["total"] == 0
    assert client.get(f"{LM}/{mid}").status_code == 404
    assert client.get(f"/api/v1/imports/documents/{doc['id']}/file").status_code == 404


def test_package_attach_media_access_and_retry(client, mock_ai, local_storage, db):
    _admin(client)
    audio = upload_media(client).json()
    doc = upload_doc(client).json()
    job = _run(client, doc["id"])
    _approve_keyed(client, job["id"])
    aid = client.get(f"{CS}/by-file/media/{audio['id']}").json()["id"]

    body = {"source": "document", "file_id": doc["id"], "role": "question_document"}
    assert client.post(f"{CS}/items/{aid}/files", json=body).status_code == 200
    d = client.post(f"{CS}/items/{aid}/files", json={**body, "role": "answer_key"}).json()  # idempotent
    assert db.scalar(select(func.count()).select_from(LearningMaterialAsset)) == 1
    assert [f["role"] for f in d["files"]] == ["primary", "answer_key"]
    assert d["is_package"] is True and d["gradable_count"] == 2 and "quiz" in d["views"]
    # File paket tidak muncul lagi sebagai materi terpisah
    lst = client.get(f"{CS}/items").json()
    assert lst["total"] == 1 and lst["items"][0]["id"] == aid
    assert client.get(f"{CS}/items", params={"file_type": "package"}).json()["total"] == 1
    # Primary tidak bisa dilampirkan ke dirinya sendiri
    r = client.post(f"{CS}/items/{aid}/files", json={"source": "media", "file_id": audio["id"], "role": "reference"})
    assert r.status_code == 409

    # Retry transkripsi idempotent: satu job, tidak digandakan
    db.add(TranscriptionJob(media_id=uuid.UUID(audio["id"]), user_id=db.scalar(select(AuditLog.user_id).limit(1)),
                            status=TranscriptionStatus.FAILED, error_message="worker timeout"))
    db.commit()
    d = client.get(f"{CS}/items/{aid}").json()
    tj = next(j for j in d["jobs"] if j["kind"] == "transcription")
    assert tj["status"] == "failed" and tj["retryable"] is True
    d = client.post(f"{CS}/items/{aid}/retry").json()
    assert next(j for j in d["jobs"] if j["kind"] == "transcription")["status"] == "queued"
    client.post(f"{CS}/items/{aid}/retry")
    assert db.scalar(select(func.count()).select_from(TranscriptionJob)) == 1
    # Job transkripsi masih berjalan -> publish gate menahan
    assert client.post(f"{CS}/items/{aid}/publish").status_code == 422
    db.execute(TranscriptionJob.__table__.update().values(status="completed", progress=100))
    db.commit()
    # Level JLPT wajib sebelum terbit (menentukan grup Media Library), tidak pernah ditebak dari nama file
    r = client.post(f"{CS}/items/{aid}/publish")
    assert r.status_code == 422 and any("JLPT level" in c for c in r.json()["error"]["checks"])
    assert client.patch(f"{CS}/items/{aid}", json={"jlpt_level": 3}).status_code == 200
    assert client.post(f"{CS}/items/{aid}/publish").status_code == 200

    # Learner: audio dan PDF paket bisa dibuka lewat endpoint berizin, katalog Media Library berisi keduanya
    _learner(client)
    assert client.get(f"/api/v1/media/assets/{audio['id']}/locate").status_code == 200
    assert client.get(f"/api/v1/imports/documents/{doc['id']}/file").status_code == 200
    cat = client.get("/api/v1/media/published").json()
    assert sorted(c["role"] for c in cat) == ["answer_key", "primary"]
    assert all("storage_key" not in c for c in cat)
    assert client.get(f"{LM}/{aid}").json()["package"][1]["role"] == "answer_key"

    # Dependensi: file yang dipakai materi published tidak bisa dihapus admin
    client.post("/api/v1/auth/logout")
    client.post("/api/v1/auth/login", json={"email": "admin@example.com", "password": "Password123"})
    r = client.delete(f"/api/v1/media/assets/{audio['id']}")
    assert r.status_code == 409
    used = client.get(f"/api/v1/media/assets/{audio['id']}").json()["used_in"]
    assert used == [{"material_id": aid, "title": None, "publish_status": "published", "role": "primary"}]
    link = d["files"][1]["link_id"]
    assert client.delete(f"{CS}/items/{aid}/files/{link}").json()["package_count"] == 0


def test_admin_scope_is_per_owner(client, mock_ai):
    _admin(client)
    upload_doc(client)
    mid = client.get(f"{CS}/items").json()["items"][0]["id"]
    client.post("/api/v1/auth/logout")
    _admin(client, "admin2@example.com")
    assert client.get(f"{CS}/items").json()["total"] == 0
    assert client.get(f"{CS}/items/{mid}").status_code == 404
    assert client.post(f"{CS}/items/{mid}/publish").status_code == 404
    assert client.patch(f"{CS}/items/{mid}", json={"title": "x"}).status_code == 404


def test_import_settings_categories_process_and_jlpt_library(client, mock_ai, db):
    _admin(client)
    doc = upload_doc(client).json()
    mid = client.get(f"{CS}/by-file/document/{doc['id']}").json()["id"]
    # Kategori opsional: [] = mode auto (kelima kategori dideteksi), tidak memblokir Save maupun publish gate
    auto = client.patch(f"{CS}/items/{mid}", json={"target_categories": []})
    assert auto.status_code == 200 and auto.json()["target_categories"] == [] and auto.json()["category_mode"] == "auto"
    cat_check = next(c for c in auto.json()["checklist"] if c["id"] == "categories")
    assert cat_check["ok"] is True and "Auto-detect" in cat_check["message"]
    one = client.patch(f"{CS}/items/{mid}", json={"target_categories": ["grammar"]}).json()
    assert one["target_categories"] == ["grammar"] and one["category_mode"] == "selected"
    sub = client.patch(f"{CS}/items/{mid}", json={"target_categories": ["reading", "kanji"]}).json()
    assert sub["target_categories"] == ["kanji", "reading"]
    assert client.patch(f"{CS}/items/{mid}", json={"target_categories": ["bogus"]}).status_code == 422
    d = client.patch(f"{CS}/items/{mid}", json={
        "title": "JLPT N3 Latihan", "jlpt_level": 3,
        "target_categories": ["reading", "kanji", "reading", "grammar", "vocabulary", "listening"]}).json()
    assert d["target_categories"] == ["kanji", "vocabulary", "grammar", "reading", "listening"]
    assert d["level_source"] == "admin"

    # Proses dari Content Studio: hak pakai wajib, job ekstraksi lama dipakai ulang (idempotent), tidak terbit
    assert client.post(f"{CS}/items/{mid}/process", json={"rights_confirmed": False}).status_code == 422
    out = client.post(f"{CS}/items/{mid}/process", json={"rights_confirmed": True, "ai_consent": True}).json()
    started = out["started"]
    assert [s["status"] for s in started] == ["started"] and started[0]["kind"] == "extraction"
    job_id = started[0]["job_id"]
    again = client.post(f"{CS}/items/{mid}/process", json={"rights_confirmed": True, "ai_consent": True}).json()
    assert again["started"][0]["job_id"] == job_id and again["started"][0]["status"] in ("running", "skipped")
    from app.models import ExtractionJob
    assert db.scalar(select(func.count()).select_from(ExtractionJob)) == 1
    meta = db.get(ExtractionJob, uuid.UUID(job_id)).meta
    assert meta["target_categories"] == ["kanji", "vocabulary", "grammar", "reading", "listening"]
    assert meta["jlpt_level"] == 3
    job = client.get(f"/api/v1/imports/jobs/{job_id}").json()
    for _ in range(10):
        if job["status"] not in ("queued", "extracting", "detecting", "structuring"):
            break
        job = client.post(f"/api/v1/imports/jobs/{job_id}/step").json()
    assert out["item"]["publish_status"] == "draft"
    _approve_keyed(client, job_id)

    d = client.get(f"{CS}/items/{mid}").json()
    assert sum(d["category_counts"].values()) == d["question_count"] > 0
    assert d["out_of_scope_count"] == 0
    # Kategori target dipersempit: soal di luar pilihan ditandai (peringatan), bukan dibuang
    only = "listening" if "listening" not in d["category_counts"] else "kanji"
    d2 = client.patch(f"{CS}/items/{mid}", json={"target_categories": [only]}).json()
    scope = next(c for c in d2["checklist"] if c["id"] == "scope")
    assert d2["out_of_scope_count"] == d2["question_count"] and scope["ok"] is False and scope["blocking"] is False
    client.patch(f"{CS}/items/{mid}", json={"target_categories": list(d["category_counts"])})
    assert client.post(f"{CS}/items/{mid}/publish").status_code == 200

    # Media Library: grup JLPT N3 otomatis dari level di Content Studio, hanya ringkasan (tanpa isi soal)
    _learner(client)
    assert client.post(f"{CS}/items/{mid}/process", json={"rights_confirmed": True}).status_code == 403
    lib = client.get("/api/v1/media/library").json()
    assert {lv["level"]: lv["count"] for lv in lib["levels"]} == {5: 0, 4: 0, 3: 1, 2: 0, 1: 0}
    card = lib["items"][0]
    assert card["jlpt_level"] == 3 and card["title"] == "JLPT N3 Latihan"
    assert card["question_total"] == sum(card["category_counts"].values()) == d["gradable_count"]
    assert [s["code"] for s in card["sections"]] == [
        "language_knowledge_vocabulary", "language_knowledge_grammar_reading", "listening"]
    assert sum(s["count"] for s in card["sections"]) == card["question_total"]
    raw = client.get("/api/v1/media/library").text
    for leak in ("stem_ja", "options", "answer", "explanation", "passage", "transcript_segments", "storage_key"):
        assert leak not in raw
    assert client.get("/api/v1/media/library", params={"level": 2}).json()["items"] == []

    # Ubah level setelah terbit: tercatat di audit log, kartu pindah grup tanpa menyalin file
    client.post("/api/v1/auth/logout")
    client.post("/api/v1/auth/login", json={"email": "admin@example.com", "password": "Password123"})
    assert client.patch(f"{CS}/items/{mid}", json={"jlpt_level": None}).status_code == 409
    assert client.patch(f"{CS}/items/{mid}", json={"jlpt_level": 2}).status_code == 200
    assert db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == "content.level_changed")) == 1
    lib = client.get("/api/v1/media/library").json()
    assert lib["items"][0]["jlpt_level"] == 2
    assert [s["code"] for s in lib["items"][0]["sections"]] == ["language_knowledge_reading", "listening"]


def test_process_audio_queues_one_transcription(client, mock_ai, local_storage, db):
    _admin(client)
    audio = upload_media(client).json()
    mid = client.get(f"{CS}/by-file/media/{audio['id']}").json()["id"]
    out = client.post(f"{CS}/items/{mid}/process", json={"rights_confirmed": True}).json()
    assert [(s["kind"], s["status"]) for s in out["started"]] == [("transcription", "started")]
    again = client.post(f"{CS}/items/{mid}/process", json={"rights_confirmed": True}).json()
    assert again["started"][0]["status"] == "running"
    assert db.scalar(select(func.count()).select_from(TranscriptionJob)) == 1
    assert out["item"]["publish_status"] == "draft"


def test_extraction_mode_menu_local_and_ai_without_key(client, db, monkeypatch):
    """Menu ekstraksi: mode lokal selalu bisa; mode AI tanpa API key gagal dengan pesan jelas (tidak diam-diam lokal)."""
    from app.core.config import get_settings
    from app.services import import_service
    register(client)
    monkeypatch.setattr(get_settings(), "ai_provider", "none")
    with __import__("pytest").raises(Exception) as ei:
        import_service.resolve_mode("ai", False, False)
    assert getattr(ei.value, "status_code", None) == 422 and "API key" in str(ei.value.detail)
    assert import_service.resolve_mode("local", True, True) == (False, False)
    assert import_service.resolve_mode(None, True, False) == (True, False)
    monkeypatch.setattr(get_settings(), "ai_provider", "mock")
    assert import_service.resolve_mode("ai", False, False) == (True, True)


def test_process_with_ai_mode_but_no_key_reports_clear_failure(client, db, monkeypatch):
    from app.core.config import get_settings
    _admin(client)
    monkeypatch.setattr(get_settings(), "ai_provider", "none")
    upload_doc(client)
    mid = client.get(f"{CS}/items").json()["items"][0]["id"]
    r = client.post(f"{CS}/items/{mid}/process", json={"rights_confirmed": True, "extraction_mode": "ai",
                                                       "ai_consent": True})
    assert r.status_code == 200, r.text
    [s] = [x for x in r.json()["started"] if x["kind"] == "extraction"]
    assert s["status"] == "failed" and "API key" in (s["message"] or "")
    # mode lokal tetap jalan tanpa AI
    r = client.post(f"{CS}/items/{mid}/process", json={"rights_confirmed": True, "extraction_mode": "local"})
    [s] = [x for x in r.json()["started"] if x["kind"] == "extraction"]
    assert s["status"] == "started"
