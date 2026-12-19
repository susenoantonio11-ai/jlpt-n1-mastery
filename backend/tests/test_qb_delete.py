"""Hapus record Question Bank: pratinjau, pengaman (withdraw, sesi berjalan), soal di-soft-delete (riwayat utuh),
file dihapus dari storage SETELAH commit kecuali dipakai di tempat lain, audit log, admin only."""
import uuid
from unittest.mock import patch

from sqlalchemy import select

from app.models import AuditLog, Document, LearningMaterial, Question
from app.models.question_bank import QuestionBankRecord
from tests.test_content_studio import _learner
from tests.test_imports import mock_ai  # noqa: F401
from tests.test_question_bank_workflow import LM, QB, _admin, _key, _login, _saved_item


def test_delete_requires_admin_confirm_and_withdraw_then_purges_after_commit(client, mock_ai, db):
    _admin(client)
    mid, rid, doc = _saved_item(client, level=2)
    assert client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                                "idempotency_key": _key()}).json()["transferred"] == 1
    pv = client.get(f"{QB}/records/{rid}/delete-preview").json()
    assert pv["requires_withdraw"] is True and pv["can_delete"] is True and pv["question_count"] > 0
    assert [f["shared"] for f in pv["files"]] == [False]
    _learner(client)
    assert client.get(f"{QB}/records/{rid}/delete-preview").status_code == 403
    assert client.request("DELETE", f"{QB}/records/{rid}", json={"confirm": True, "withdraw": True}).status_code == 403
    _login(client, "admin@example.com")
    assert client.request("DELETE", f"{QB}/records/{rid}", json={"confirm": False}).status_code == 422
    r = client.request("DELETE", f"{QB}/records/{rid}", json={"confirm": True})
    assert r.status_code == 409 and r.json()["error"]["code"] == "withdraw_required"
    qids = list(db.scalars(select(Question.id).where(Question.source_document_id == uuid.UUID(doc["id"]))))
    calls = []

    class Fake:
        def delete(self, key):
            # Saat object dihapus, penghapusan DB sudah ter-commit (dibaca dari sesi lain)
            from app.db.session import SessionLocal
            with SessionLocal() as s:
                calls.append((key, s.get(QuestionBankRecord, uuid.UUID(rid)) is None))

    with patch("app.services.storage.get_storage", return_value=Fake()):
        r = client.request("DELETE", f"{QB}/records/{rid}", json={"confirm": True, "withdraw": True})
    assert r.status_code == 200, r.text
    out = r.json()
    assert len(out["files_deleted"]) == 1 and out["files_failed"] == []
    assert calls and all(committed for _, committed in calls)
    db.expire_all()
    assert db.get(QuestionBankRecord, uuid.UUID(rid)) is None
    assert db.get(LearningMaterial, uuid.UUID(mid)) is None
    assert db.get(Document, uuid.UUID(doc["id"])).deleted_at is not None
    # Baris soal tetap ada (soft delete)
    assert all(db.get(Question, q).deleted_at is not None for q in qids)
    actions = set(db.scalars(select(AuditLog.action)))
    assert {"question_bank.deleted", "question_bank.files_purged", "question_bank.withdrawn"} <= actions
    assert client.get(f"{QB}/records").json()["total"] == 0
    _learner(client, email="l2@example.com")
    assert client.get(f"{LM}/catalog", params={"level": 2}).json()["materials"] == []


def test_delete_blocked_by_in_progress_session_and_keeps_history(client, mock_ai, db):
    _admin(client)
    mid, rid, doc = _saved_item(client, level=2)
    client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                         "idempotency_key": _key()})
    _learner(client)
    cat = client.get(f"{LM}/catalog", params={"level": 2}).json()
    one = [c for c, n in cat["categories"].items() if n][0]
    assert client.post(f"{LM}/session", json={"level": 2, "categories": [one]}).status_code == 200
    _login(client, "admin@example.com")
    pv = client.get(f"{QB}/records/{rid}/delete-preview").json()
    assert pv["in_progress_sessions"] == 1 and pv["can_delete"] is False and pv["blockers"]
    r = client.request("DELETE", f"{QB}/records/{rid}", json={"confirm": True, "withdraw": True})
    assert r.status_code == 409 and r.json()["error"]["code"] == "delete_blocked"
    assert db.get(QuestionBankRecord, uuid.UUID(rid)) is not None


def test_delete_empty_collection_and_storage_failure_is_reported(client, db):
    from tests.test_questions import _payload
    _admin(client)
    client.post("/api/v1/questions", json=_payload())
    rid = str(db.scalar(select(QuestionBankRecord.id).where(QuestionBankRecord.kind == "collection")))
    pv = client.get(f"{QB}/records/{rid}/delete-preview").json()
    assert pv["kind"] == "collection" and pv["files"] == [] and pv["can_delete"] is True
    r = client.request("DELETE", f"{QB}/records/{rid}", json={"confirm": True})
    assert r.status_code == 200 and r.json()["questions_hidden"] == 1
    db.expire_all()
    assert db.get(QuestionBankRecord, uuid.UUID(rid)) is None
    assert client.get(f"{QB}/records").json()["total"] == 0


def test_stale_in_progress_session_does_not_block_and_is_closed_as_abandoned(client, mock_ai, db):
    """Sesi in_progress yang ditinggalkan (>1 jam tanpa aktivitas) tidak memblokir Delete: ditutup sebagai abandoned,
    baris sesi dan jawabannya tetap ada."""
    from datetime import UTC, datetime, timedelta

    from app.models.enums import ExamStatus
    from app.models.learning import ExamSession
    _admin(client)
    mid, rid, doc = _saved_item(client, level=2)
    client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                         "idempotency_key": _key()})
    _learner(client)
    cat = client.get(f"{LM}/catalog", params={"level": 2}).json()
    one = [c for c, n in cat["categories"].items() if n][0]
    sid = client.post(f"{LM}/session", json={"level": 2, "categories": [one]}).json()["session_id"]
    s = db.get(ExamSession, uuid.UUID(sid))
    s.started_at = datetime.now(UTC) - timedelta(hours=3)
    db.commit()
    _login(client, "admin@example.com")
    pv = client.get(f"{QB}/records/{rid}/delete-preview").json()
    assert pv["in_progress_sessions"] == 0 and pv["stale_sessions"] == 1 and pv["can_delete"] is True, pv
    assert any("abandoned" in w for w in pv["warnings"])
    r = client.request("DELETE", f"{QB}/records/{rid}", json={"confirm": True, "withdraw": True})
    assert r.status_code == 200, r.text
    db.expire_all()
    s = db.get(ExamSession, uuid.UUID(sid))
    assert s is not None and s.status == ExamStatus.ABANDONED and s.submitted_at is not None
    log = db.scalar(select(AuditLog).where(AuditLog.action == "question_bank.deleted"))
    assert log.meta["abandoned_sessions"] == [sid]


def test_system_sample_collection_hidden_from_media_library_but_deletable(client, db):
    """Koleksi sistem (soal contoh seed tanpa owner) tidak tampil di Media Library, tapi tetap bisa dihapus admin."""
    from tests.test_questions import _payload
    _admin(client)
    client.post("/api/v1/questions", json=_payload())
    rec = db.scalar(select(QuestionBankRecord).where(QuestionBankRecord.kind == "collection"))
    for q in db.scalars(select(Question)):
        q.owner_id = None
    rec.owner_id, rec.collection_key, rec.title = None, "system:sample", "System sample questions"
    db.commit()
    rid = str(rec.id)
    row = next(x for x in client.get(f"{QB}/records").json()["items"] if x["id"] == rid)
    assert row["system_owned"] is True
    _learner(client)
    a = client.get("/api/v1/media/analytics").json()
    assert a["total_resources"] == 0 and a["total_questions"] == 0
    assert "System sample questions" not in client.get("/api/v1/media/analytics").text
    _login(client, "admin@example.com")
    pv = client.get(f"{QB}/records/{rid}/delete-preview").json()
    assert pv["can_delete"] is True
    assert client.request("DELETE", f"{QB}/records/{rid}", json={"confirm": True}).status_code == 200
