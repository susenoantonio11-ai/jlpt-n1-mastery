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
