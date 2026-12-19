"""Satu bank soal: Save review ekstraksi, soal manual, dan migrasi question bank lama semuanya berakhir di
Question Bank (Resources Studio). Migrasi idempotent, tidak menghapus soal, dan bisa di-rollback."""
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select

from app.models import Document, LearningMaterial, Question, UserAnswer
from app.models.enums import PracticeMode
from app.models.question_bank import QuestionBankRecord, QuestionBankRecordQuestion
from app.services import question_bank_service as qb
from tests.test_content_studio import _admin, _learner
from tests.test_imports import _run, _upload as upload_doc, mock_ai  # noqa: F401
from tests.test_questions import _payload, _system_question

QB = "/api/v1/question-bank"


def _login(client, email):
    client.post("/api/v1/auth/logout")
    assert client.post("/api/v1/auth/login", json={"email": email, "password": "Password123"}).status_code == 200


def test_review_save_goes_to_new_question_bank(client, mock_ai, db):
    _admin(client)
    doc = upload_doc(client).json()
    job = _run(client, doc["id"])
    items = client.get(f"/api/v1/imports/jobs/{job['id']}/candidates").json()["items"]
    r = client.post("/api/v1/imports/candidates/approve", json={"ids": [items[0]["id"]]})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["approved"] == 1 and len(out["record_ids"]) == 1
    rec = db.get(QuestionBankRecord, uuid.UUID(out["record_ids"][0]))
    m = db.get(LearningMaterial, rec.material_id)
    assert rec.kind == "material" and str(m.document_id) == doc["id"] and m.publish_status == "draft"
    # Record langsung terlihat di Question Bank, lengkap dengan daftar soalnya
    lst = client.get(f"{QB}/records").json()
    assert lst["total"] == 1 and lst["summary"]["unlinked_questions"] == 0
    qs = client.get(f"{QB}/records/{rec.id}/questions").json()
    assert qs["total"] == 1 and qs["items"][0]["id"] == out["question_ids"][0]
    assert client.get(f"{QB}/questions/{out['question_ids'][0]}/record").json()["record_id"] == str(rec.id)
    # Approve soal berikutnya dari file yang sama tidak membuat record kedua
    r = client.post("/api/v1/imports/candidates/approve", json={"ids": [items[1]["id"]]})
    assert r.json()["record_ids"] == out["record_ids"]
    assert db.scalar(select(func.count()).select_from(QuestionBankRecord)) == 1


def test_manual_question_lands_in_collection(client, db):
    _admin(client)
    q = client.post("/api/v1/questions", json=_payload()).json()
    rid = db.scalar(select(QuestionBankRecordQuestion.record_id).where(
        QuestionBankRecordQuestion.question_id == uuid.UUID(q["id"])))
    rec = db.get(QuestionBankRecord, rid)
    assert rec.kind == "collection" and rec.collection_key.startswith("manual:")
    row = next(x for x in client.get(f"{QB}/records").json()["items"] if x["id"] == str(rid))
    assert row["kind"] == "collection" and row["question_count"] == 1 and row["material_id"] is None
    # Koleksi bisa diganti nama/level dan, setelah level diisi, ditransfer ke Learning Material
    p = client.patch(f"{QB}/records/{rid}", json={"name": "Latihan manual N1", "jlpt_level": 1})
    assert p.status_code == 200 and p.json()["name"] == "Latihan manual N1" and p.json()["version"] == 2
    pv = client.post(f"{QB}/transfers/preview", json={"record_ids": [str(rid)], "destination": "learning_material",
                                                      "idempotency_key": "abcdefgh1"}).json()
    assert pv["ready"] == 1 and pv["items"][0]["kind"] == "collection"
    t = client.post(f"{QB}/transfers", json={"record_ids": [str(rid)], "destination": "learning_material",
                                             "idempotency_key": "abcdefgh2"}).json()
    assert t["transferred"] == 1


def test_migrate_legacy_is_complete_idempotent_and_reversible(client, mock_ai, db):
    _admin(client)
    # 1) soal dokumen lama tanpa record (dibuat sebelum workflow baru)
    doc = upload_doc(client).json()
    job = _run(client, doc["id"])
    items = client.get(f"/api/v1/imports/jobs/{job['id']}/candidates").json()["items"]
    client.post("/api/v1/imports/candidates/approve", json={"ids": [items[0]["id"]]})
    db.execute(QuestionBankRecord.__table__.delete())
    db.execute(LearningMaterial.__table__.delete())
    db.commit()
    # 2) soal learner manual, 3) soal sistem (seed), 4) soal dari file yang sudah dihapus
    _learner(client)
    manual = client.post("/api/v1/questions", json=_payload(stem_ja="手入力の問題")).json()
    db.execute(QuestionBankRecordQuestion.__table__.delete())
    db.execute(QuestionBankRecord.__table__.delete())
    db.commit()
    sysq = _system_question(db)
    learner_id = db.get(Question, uuid.UUID(manual["id"])).owner_id
    db.add(UserAnswer(user_id=learner_id, question_id=sysq.id, is_correct=True, mode=PracticeMode.LEARNING))
    gone = Document(owner_id=learner_id, original_filename="lama.pdf", mime_type="application/pdf", size_bytes=1,
                    sha256="0" * 64, storage_key=f"x/{uuid.uuid4()}", deleted_at=datetime.now(UTC))
    db.add(gone)
    db.flush()
    orphan = Question(owner_id=learner_id, category=sysq.category, stem_ja="消えた資料", difficulty=3,
                      source_type="document", source_document_id=gone.id)
    db.add(orphan)
    db.commit()
    total = db.scalar(select(func.count()).select_from(Question))
    assert len(qb.unlinked_question_ids(db)) == total == 4

    rep = qb.migrate_legacy(db)  # dry-run: hitung lalu rollback
    db.rollback()
    assert rep["unlinked_before"] == 4 and rep["unlinked_after"] == 0
    assert rep["materials_created"] == 1 and rep["material_records_created"] == 1
    assert rep["collections_created"] == 3 and rep["questions_linked"] == 3
    assert db.scalar(select(func.count()).select_from(QuestionBankRecord)) == 0

    rep = qb.migrate_legacy(db)
    db.commit()
    assert rep["unlinked_after"] == 0
    assert db.scalar(select(func.count()).select_from(Question)) == total  # tidak ada soal hilang
    assert db.scalar(select(func.count()).select_from(UserAnswer)) == 1   # riwayat jawaban utuh
    again = qb.migrate_legacy(db)
    db.commit()
    assert again["unlinked_before"] == 0 and again["questions_linked"] == 0 and not again["created"]["records"]
    lst = client.get(f"{QB}/records")
    assert lst.status_code == 403  # learner tidak boleh melihat Question Bank
    _login(client, "admin@example.com")
    lst = client.get(f"{QB}/records").json()
    assert lst["summary"]["total_questions"] == 4 and lst["summary"]["unlinked_questions"] == 0
    kinds = sorted(x["kind"] for x in lst["items"])
    assert kinds == ["collection", "collection", "collection", "material"]

    back = qb.rollback_legacy(db)
    db.commit()
    assert back["links_removed"] == 3 and back["records_removed"] == 4 and back["materials_removed"] == 1
    assert db.scalar(select(func.count()).select_from(Question)) == total
    assert len(qb.unlinked_question_ids(db)) == 4
