"""Transfer Question Bank -> Learning Material: jalur sah untuk halaman gagal (acknowledge sadar, tercatat di audit
log, gate tetap ada), isi level dari dialog, dan koleksi tanpa file yang bisa ditransfer setelah level diisi."""
import uuid

import pytest

from sqlalchemy import select

from app.models import AuditLog, Document, ExtractionJob
from app.models.question_bank import QuestionBankRecord
from tests.test_content_studio import _learner
from tests.test_question_bank_workflow import CS, LM, QB, _admin, _key, _login, _saved_item
from tests.test_imports import mock_ai  # noqa: F401


def _preview(client, rid):
    r = client.post(f"{QB}/transfers/preview", json={"record_ids": [rid], "destination": "learning_material",
                                                     "idempotency_key": _key()})
    assert r.status_code == 200, r.text
    return r.json()["items"][0]


def _fail_page(db, doc_id, page=2, status="failed"):
    job = db.scalar(select(ExtractionJob).where(ExtractionJob.document_id == uuid.UUID(doc_id))
                    .order_by(ExtractionJob.created_at.desc()).limit(1))
    units = list(job.pages or [])
    if not units:
        units.append({"index": 0, "kind": "text", "pages": [1], "status": "done", "questions": 1, "text": "x"})
    if status == "needs_review":  # OCR selesai tapi konflik belum terselesaikan (kasus produksi 10-7.pdf)
        units.append({"index": len(units), "kind": "scan", "pages": [page], "status": "done", "questions": 1,
                      "method": "local_ocr", "text": "問題1 本文", "ocr_status": "needs_review"})
    else:
        units.append({"index": len(units), "kind": "scan", "pages": [page], "status": "failed",
                      "error": "OCR gagal", "questions": 0, "method": "local_ocr", "text": ""})
    job.pages = units
    doc = db.get(Document, uuid.UUID(doc_id))
    doc.page_count = max(doc.page_count or 0, page)
    db.commit()
    return job




@pytest.mark.parametrize("status", ["failed", "needs_review"])
def test_failed_pages_block_until_acknowledged_from_transfer_dialog(client, mock_ai, db, status):
    _admin(client)
    mid, rid, doc = _saved_item(client, level=1, title="N1 Paket")
    job = _fail_page(db, doc["id"], status=status)
    it = _preview(client, rid)
    assert it["ok"] is False and it["needs_level"] is False
    assert it["blocking_pages"] and it["blocking_pages"][0]["pages"] == [2]
    assert any("page 2" in w for w in it["warnings"])
    # Transfer tetap ditolak (gate tidak dimatikan)
    out = client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                               "idempotency_key": _key()}).json()
    assert out["failed"] == 1
    url = f"{QB}/records/{rid}/acknowledge-pages"
    assert client.post(url, json={"note": "pendek", "confirm": True}).status_code == 422
    assert client.post(url, json={"note": "File sumber hilang dari storage", "confirm": False}).status_code == 422
    _learner(client)
    assert client.post(url, json={"note": "File sumber hilang dari storage", "confirm": True}).status_code == 403
    _login(client, "admin@example.com")
    r = client.post(url, json={"note": "File sumber hilang dari storage", "confirm": True})
    assert r.status_code == 200, r.text
    it = r.json()["items"][0]
    assert it["ok"] is True and it["blocking_pages"] == []
    assert client.post(url, json={"note": "File sumber hilang dari storage", "confirm": True}).status_code == 422
    actions = set(db.scalars(select(AuditLog.action)))
    assert {"question_bank.pages_acknowledged", "import.pages_acknowledged"} <= actions
    db.refresh(job)
    assert job.meta["acknowledged_pages"] == [2]
    h = client.get(f"{QB}/records/{rid}/history").json()
    assert any(e["action"] == "pages_acknowledged" for e in h["entries"])
    out = client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                               "idempotency_key": _key()}).json()
    assert out["transferred"] == 1, out
    _learner(client, email="l2@example.com")
    cat = client.get(f"{LM}/catalog", params={"level": 1}).json()
    assert [m["id"] for m in cat["materials"]] == [mid] and cat["materials"][0]["kind"] == "material"


def test_collection_needs_level_then_transfers_and_learner_can_study(client, mock_ai, db):
    from tests.test_questions import _payload
    _admin(client)
    for i in range(3):
        assert client.post("/api/v1/questions", json=_payload(stem_ja=f"春（　　）{i}")).status_code in (200, 201)
    rid = str(db.scalar(select(QuestionBankRecord.id).where(QuestionBankRecord.kind == "collection")))
    it = _preview(client, rid)
    assert it["kind"] == "collection" and it["ok"] is False and it["needs_level"] is True
    assert it["question_count"] == 3
    # Level diisi admin dari dialog (PATCH record), tidak ditebak
    assert client.patch(f"{QB}/records/{rid}", json={"jlpt_level": 1}).status_code == 200
    it = _preview(client, rid)
    assert it["ok"] is True and it["needs_level"] is False
    out = client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                               "idempotency_key": _key()}).json()
    assert out["transferred"] == 1, out
    assert client.patch(f"{QB}/records/{rid}", json={"jlpt_level": None}).status_code == 409

    _learner(client)
    cat = client.get(f"{LM}/catalog", params={"level": 1}).json()
    assert len(cat["materials"]) == 1
    m = cat["materials"][0]
    assert m["id"] == rid and m["kind"] == "collection" and m["question_total"] == 3
    assert next(x for x in cat["levels"] if x["level"] == 1)["materials"] == 1
    assert client.post(f"{LM}/session/count", json={"level": 1, "categories": ["grammar"]}).json()["matching"] == 3
    s = client.post(f"{LM}/session", json={"level": 1, "categories": ["grammar"], "material_ids": [rid]})
    assert s.status_code == 200, s.text
    assert s.json()["total_questions"] == 3
    sess = client.get(f"/api/v1/practice/sessions/{s.json()['session_id']}")
    assert sess.status_code == 200, sess.text
    a = client.get("/api/v1/media/analytics").json()
    res = next(r for r in a["resources"] if r["record_id"] == rid)
    # Sudah di Learning Center, tetapi di Media Library tetap hanya resource tanpa tautan workspace
    assert res["status"] == "resource" and "material_id" not in res and "in_learning_center" not in res
    assert "/practice/materials" not in client.get("/api/v1/media/analytics").text

    # Withdraw: hilang lagi dari Learning Center
    _login(client, "admin@example.com")
    client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                         "idempotency_key": _key(), "action": "withdraw"})
    _login(client, "learner@example.com")
    assert client.get(f"{LM}/catalog", params={"level": 1}).json()["materials"] == []
