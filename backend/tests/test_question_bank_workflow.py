"""Question Bank workflow: Save Content Studio -> record kanonik -> transfer idempotent ke Learning Material dan
Media Library, folder, revisi, OUTDATED/re-sync, RBAC admin, agregasi Media Library, Learning Materials per kategori."""
import uuid

from sqlalchemy import func, select

from app.models import AuditLog, LearningMaterial, Question
from app.models.question_bank import (
    QuestionBankRecord,
    QuestionBankRevision,
    QuestionBankTransfer,
    QuestionBankTransferEvent,
)
from app.services import question_bank_service as qb
from tests.conftest import register
from tests.test_content_studio import _admin, _approve_keyed, _learner
from tests.test_imports import _run, _upload as upload_doc, mock_ai  # noqa: F401

CS = "/api/v1/content-studio"
QB = "/api/v1/question-bank"
LM = "/api/v1/learning-materials"


def _login(client, email):
    client.post("/api/v1/auth/logout")
    assert client.post("/api/v1/auth/login", json={"email": email, "password": "Password123"}).status_code == 200


def _saved_item(client, level=2, title="N2 Bunpo 01"):
    doc = upload_doc(client).json()
    mid = client.get(f"{CS}/by-file/document/{doc['id']}").json()["id"]
    job = _run(client, doc["id"])
    r = client.post(f"{CS}/items/{mid}/save")
    assert r.status_code == 422 and r.json()["error"]["code"] == "save_gate"  # review belum selesai
    _approve_keyed(client, job["id"])
    # Save hasil review (approve) langsung menaruh soal di Question Bank: record material sudah ada
    rec = client.get(f"{CS}/items/{mid}").json()["question_bank_id"]
    assert rec
    assert client.patch(f"{CS}/items/{mid}", json={"title": title, "jlpt_level": level}).status_code == 200
    r = client.post(f"{CS}/items/{mid}/save")
    assert r.status_code == 200, r.text
    assert r.json()["created"] is False and r.json()["record_id"] == rec
    return mid, r.json()["record_id"], doc


def _key():
    return f"test-{uuid.uuid4().hex}"


def test_non_admin_denied_question_bank_api(client):
    register(client)
    rid = uuid.uuid4()
    calls = [
        ("get", f"{QB}/records", None), ("get", f"{QB}/records/{rid}", None),
        ("patch", f"{QB}/records/{rid}", {"name": "x"}), ("get", f"{QB}/records/{rid}/history", None),
        ("post", f"{QB}/records/move", {"record_ids": [str(rid)], "folder_id": None}),
        ("post", f"{QB}/transfers", {"record_ids": [str(rid)], "destination": "media_library",
                                     "idempotency_key": "abcdefgh"}),
        ("post", f"{QB}/transfers/preview", {"record_ids": [str(rid)], "destination": "media_library",
                                             "idempotency_key": "abcdefgh"}),
        ("get", f"{QB}/folders", None), ("post", f"{QB}/folders", {"name": "x"}),
        ("patch", f"{QB}/folders/{rid}", {"name": "y"}), ("delete", f"{QB}/folders/{rid}", None),
        ("post", f"{CS}/items/{rid}/save", None),
    ]
    for method, path, body in calls:
        r = getattr(client, method)(path, **({"json": body} if body is not None else {}))
        assert r.status_code == 403, (method, path, r.status_code)
        assert r.json()["error"]["code"] == "admin_required"
    client.post("/api/v1/auth/logout")
    assert client.get(f"{QB}/records").status_code == 401


def test_save_is_idempotent_and_keeps_provenance(client, mock_ai, db):
    _admin(client)
    mid, rid, doc = _saved_item(client)
    again = client.post(f"{CS}/items/{mid}/save").json()
    assert again["record_id"] == rid and again["created"] is False
    assert db.scalar(select(func.count()).select_from(QuestionBankRecord)) == 1
    rec = db.get(QuestionBankRecord, uuid.UUID(rid))
    assert rec.provenance["documents"][0]["id"] == doc["id"]
    assert rec.provenance["documents"][0]["extraction_job_id"]
    # Save tidak menerbitkan apa pun
    assert db.get(LearningMaterial, uuid.UUID(mid)).publish_status == "draft"
    lst = client.get(f"{QB}/records").json()
    assert lst["total"] == 1 and lst["summary"]["total_questions"] == lst["items"][0]["question_count"] > 0
    row = lst["items"][0]
    assert row["name"] == "N2 Bunpo 01" and row["jlpt_level"] == 2 and row["review_state"] == "approved"
    assert row["transfers"]["learning_material"]["status"] == "not_transferred"
    assert row["transfers"]["media_library"]["status"] == "not_transferred"
    assert client.get(f"{CS}/items/{mid}").json()["question_bank_id"] == rid


def test_folders_rename_move_and_revisions(client, mock_ai, db):
    _admin(client)
    _, rid, _ = _saved_item(client)
    f = client.post(f"{QB}/folders", json={"name": "JLPT N2"}).json()
    sub = client.post(f"{QB}/folders", json={"name": "Bunpo", "parent_id": f["id"]}).json()
    assert sub["path"] == "JLPT N2 / Bunpo"
    assert client.post(f"{QB}/folders", json={"name": "jlpt n2"}).status_code == 409  # nama unik per induk
    assert client.patch(f"{QB}/folders/{f['id']}", json={"parent_id": sub["id"]}).status_code == 422  # siklus
    assert client.patch(f"{QB}/folders/{sub['id']}", json={"name": "文法"}).json()["path"] == "JLPT N2 / 文法"
    assert client.post(f"{QB}/records/move", json={"record_ids": [rid], "folder_id": sub["id"]}).json() == {"moved": 1}
    lst = client.get(f"{QB}/records", params={"folder_id": f["id"]}).json()  # termasuk subfolder
    assert lst["total"] == 1 and lst["items"][0]["folder_path"] == "JLPT N2 / 文法"
    assert next(x for x in lst["folders"] if x["id"] == f["id"])["record_count"] == 1
    assert client.delete(f"{QB}/folders/{sub['id']}").status_code == 409  # tidak kosong
    # Edit/update: nama dan level ditulis ke materi Content Studio yang sama, file biner tidak berubah
    r = client.patch(f"{QB}/records/{rid}", json={"name": "N2 Bunpo 01 (rev)", "jlpt_level": 1})
    assert r.status_code == 200 and r.json()["name"] == "N2 Bunpo 01 (rev)" and r.json()["version"] == 2
    h = client.get(f"{QB}/records/{rid}/history").json()
    actions = [e["action"] for e in h["entries"] if e["kind"] == "revision"]
    assert actions == ["metadata_updated", "moved", "saved"]
    assert h["entries"][0]["changes"]["jlpt_level"] == [2, 1]
    assert db.scalar(select(func.count()).select_from(QuestionBankRevision)) == 3


def test_transfers_are_separate_idempotent_and_go_outdated(client, mock_ai, db):
    _admin(client)
    mid, rid, _ = _saved_item(client)
    key = _key()
    body = {"record_ids": [rid], "destination": "media_library", "idempotency_key": key}
    pv = client.post(f"{QB}/transfers/preview", json=body).json()
    assert pv["ready"] == 1 and pv["items"][0]["jlpt_level"] == 2 and pv["total_questions"] > 0
    out = client.post(f"{QB}/transfers", json=body).json()
    assert out["transferred"] == 1 and out["results"][0]["status"] == "transferred"
    # Retry dengan key sama: replay, tanpa event/data baru
    out2 = client.post(f"{QB}/transfers", json=body).json()
    assert out2["results"][0]["outcome"] == "replayed"
    # Key baru, sumber tidak berubah: unchanged
    assert client.post(f"{QB}/transfers", json={**body, "idempotency_key": _key()}).json()["results"][0]["outcome"] \
        == "unchanged"
    assert db.scalar(select(func.count()).select_from(QuestionBankTransfer)) == 1
    # Media Library terpisah dari Learning Material: learner belum bisa membuka materi
    row = client.get(f"{QB}/records/{rid}").json()
    assert row["transfers"]["media_library"]["status"] == "transferred"
    assert row["transfers"]["learning_material"]["status"] == "not_transferred"
    assert db.get(LearningMaterial, uuid.UUID(mid)).publish_status == "draft"

    # Sumber berubah (soal diedit di luar Question Bank) -> OUTDATED, lalu re-sync eksplisit
    q = db.scalar(select(Question).where(Question.deleted_at.is_(None)).limit(1))
    q.stem_ja = q.stem_ja + "。"
    db.commit()
    row = client.get(f"{QB}/records/{rid}").json()
    assert row["version"] == 2 and row["transfers"]["media_library"]["status"] == "outdated"
    out = client.post(f"{QB}/transfers", json={**body, "idempotency_key": _key()}).json()
    assert out["results"][0]["outcome"] == "resynced"
    assert client.get(f"{QB}/records/{rid}").json()["transfers"]["media_library"]["source_version"] == 2

    # Learning Material: publish gate Content Studio dipakai, lalu materi published untuk learner
    out = client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                               "idempotency_key": _key()}).json()
    assert out["transferred"] == 1, out
    assert db.get(LearningMaterial, uuid.UUID(mid)).publish_status == "published"
    events = db.scalar(select(func.count()).select_from(QuestionBankTransferEvent))
    assert events == 4  # transfer, unchanged, resync, transfer LM (replay tidak membuat event)
    assert db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action == "question_bank.transferred")) == 2

    # Withdraw Learning Material = unpublish; unpublish dari Content Studio juga menandai not_transferred
    out = client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                               "idempotency_key": _key(), "action": "withdraw"}).json()
    assert out["results"][0]["outcome"] == "withdrawn"
    db.expire_all()
    assert db.get(LearningMaterial, uuid.UUID(mid)).publish_status == "unpublished"


def test_transfer_failure_is_recorded_and_retry_safe(client, mock_ai, db):
    _admin(client)
    mid, rid, _ = _saved_item(client)
    # Learning Material tetap memakai publish gate (level wajib); Media Library tidak
    client.patch(f"{QB}/records/{rid}", json={"jlpt_level": None})
    body = {"record_ids": [rid, str(uuid.uuid4())], "destination": "learning_material", "idempotency_key": _key()}
    out = client.post(f"{QB}/transfers", json=body).json()
    assert out["failed"] == 1 and [r["outcome"] for r in out["results"]] == ["failed", "not_found"]
    row = client.get(f"{QB}/records/{rid}").json()
    assert row["transfers"]["learning_material"]["status"] == "failed"
    assert row["transfers"]["learning_material"]["attempts"] == 1
    client.patch(f"{QB}/records/{rid}", json={"jlpt_level": 3})
    out = client.post(f"{QB}/transfers", json={**body, "idempotency_key": _key()}).json()
    assert out["transferred"] == 1
    assert db.scalar(select(func.count()).select_from(QuestionBankTransfer)) == 1


def test_media_library_takes_unleveled_files_and_collections(client, mock_ai, db):
    """Sebaran SELURUH Question Bank bisa ditransfer ke Media Library: file tanpa level (bucket "Tanpa level")
    dan koleksi (soal manual) juga. Jumlah = semua soal record, sama dengan Question Bank."""
    from tests.test_questions import _payload
    _admin(client)
    _, rid, _ = _saved_item(client)
    client.patch(f"{QB}/records/{rid}", json={"jlpt_level": None})
    client.post("/api/v1/questions", json=_payload())
    rows = client.get(f"{QB}/records").json()["items"]
    coll = next(x for x in rows if x["kind"] == "collection")
    mat = next(x for x in rows if x["id"] == rid)
    ids = [rid, coll["id"]]
    pv = client.post(f"{QB}/transfers/preview", json={"record_ids": ids, "destination": "media_library",
                                                      "idempotency_key": _key()}).json()
    assert pv["ready"] == 2 and pv["blocked"] == 0
    assert pv["total_questions"] == mat["question_count"] + coll["question_count"]
    assert any("No level" in w for i in pv["items"] for w in i["warnings"])
    out = client.post(f"{QB}/transfers", json={"record_ids": ids, "destination": "media_library",
                                               "idempotency_key": _key()}).json()
    assert out["transferred"] == 2, out
    # Koleksi tetap tidak bisa ke Learning Material
    lm = client.post(f"{QB}/transfers", json={"record_ids": [coll["id"]], "destination": "learning_material",
                                              "idempotency_key": _key()}).json()
    assert lm["failed"] == 1

    _learner(client)
    a = client.get("/api/v1/media/analytics").json()
    assert a["total_resources"] == 2
    assert a["total_questions"] == mat["question_count"] + coll["question_count"]
    assert a["levels_covered"] == []
    none = next(b for b in a["by_level"] if b["level"] == 0)
    assert none["resources"] == 2 and none["questions"] == a["total_questions"]
    assert {r["jlpt_level"] for r in a["resources"]} == {None}
    assert client.get("/api/v1/media/analytics", params={"level": 0}).json()["total_resources"] == 2
    assert client.get("/api/v1/media/analytics", params={"level": 1}).json()["total_resources"] == 0
    assert "stem_ja" not in client.get("/api/v1/media/analytics").text

    # Level koleksi diisi -> OUTDATED; soal baru di koleksi -> OUTDATED juga (re-sync eksplisit)
    _login(client, "admin@example.com")
    client.patch(f"{QB}/records/{coll['id']}", json={"jlpt_level": 1})
    row = client.get(f"{QB}/records/{coll['id']}").json()
    assert row["transfers"]["media_library"]["status"] == "outdated"
    out = client.post(f"{QB}/transfers", json={"record_ids": [coll["id"]], "destination": "media_library",
                                               "idempotency_key": _key()}).json()
    assert out["results"][0]["outcome"] == "resynced"
    client.post("/api/v1/questions", json=_payload())
    row = client.get(f"{QB}/records/{coll['id']}").json()
    assert row["question_count"] == coll["question_count"] + 1
    assert row["transfers"]["media_library"]["status"] == "outdated"
    client.post(f"{QB}/transfers", json={"record_ids": [coll["id"]], "destination": "media_library",
                                         "idempotency_key": _key()})
    _login(client, "learner@example.com")
    a = client.get("/api/v1/media/analytics").json()
    assert a["levels_covered"] == [1]
    n1 = next(b for b in a["by_level"] if b["level"] == 1)
    assert n1["questions"] == coll["question_count"] + 1


def test_media_library_analytics_counts_only_transferred_and_no_payload(client, mock_ai, db):
    _admin(client)
    _, rid1, _ = _saved_item(client, level=2, title="A")
    a = client.get("/api/v1/media/analytics").json()
    assert a["total_resources"] == 0 and a["total_questions"] == 0  # belum ditransfer
    client.post(f"{QB}/transfers", json={"record_ids": [rid1], "destination": "media_library",
                                         "idempotency_key": _key()})
    _learner(client)
    a = client.get("/api/v1/media/analytics").json()
    assert a["total_resources"] == 1 and a["levels_covered"] == [2]
    n2 = next(b for b in a["by_level"] if b["level"] == 2)
    assert n2["resources"] == 1 and n2["questions"] == a["total_questions"] > 0
    assert sum(g["questions"] for g in a["by_group"]) == a["total_questions"]
    assert a["last_updated"] is not None
    # Crossfilter level: N1 kosong
    assert client.get("/api/v1/media/analytics", params={"level": 1}).json()["total_resources"] == 0
    body = client.get("/api/v1/media/analytics").text
    for leak in ("stem_ja", "options", "is_correct", "explanation", "transcript", "storage_key", "passage"):
        assert leak not in body


def test_learning_materials_catalog_respects_selected_categories(client, mock_ai, db):
    _admin(client)
    mid, rid, _ = _saved_item(client, level=2)
    client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                         "idempotency_key": _key()})
    _learner(client)
    cat = client.get(f"{LM}/catalog", params={"level": 2}).json()
    present = [c for c, n in cat["categories"].items() if n]
    assert present and len(cat["materials"]) == 1
    assert next(x for x in cat["levels"] if x["level"] == 2)["materials"] == 1
    assert client.get(f"{LM}/catalog", params={"level": 1}).json()["materials"] == []
    one = present[0]
    s = client.post(f"{LM}/session", json={"level": 2, "categories": [one]}).json()
    assert s["total_questions"] == cat["categories"][one] and s["resumed"] is False
    sess = client.get(f"/api/v1/practice/sessions/{s['session_id']}").json()
    ids = [it["question_id"] for it in sess["items"]] if "items" in sess else None
    if ids:
        cats = set(db.scalars(select(Question.category).where(Question.id.in_([uuid.UUID(i) for i in ids]))))
        assert {c.value for c in cats} == {one}
    # Resume sesi yang sama
    assert client.post(f"{LM}/session", json={"level": 2, "categories": [one]}).json()["resumed"] is True
    # Kategori tanpa soal -> 422 (tombol Start Learning dinonaktifkan di UI)
    missing = [c for c, n in cat["categories"].items() if not n]
    if missing:
        r = client.post(f"{LM}/session", json={"level": 2, "categories": [missing[0]]})
        assert r.status_code == 422
    assert client.post(f"{LM}/session", json={"level": 2, "categories": []}).status_code == 422


def test_backfill_keeps_previously_published_materials_visible(client, mock_ai, db):
    _admin(client)
    doc = upload_doc(client).json()
    mid = client.get(f"{CS}/by-file/document/{doc['id']}").json()["id"]
    job = _run(client, doc["id"])
    _approve_keyed(client, job["id"])
    client.patch(f"{CS}/items/{mid}", json={"jlpt_level": 3})
    # Simulasikan materi yang terbit sebelum workflow Question Bank ada
    m = db.get(LearningMaterial, uuid.UUID(mid))
    m.publish_status = "published"
    db.commit()
    report = qb.backfill(db, dry_run=True)
    # Record sudah ada sejak Save review (approve); yang dilengkapi hanya status transfer
    assert report["learning_material"] == 1 and report["dry_run"] is True
    db.rollback()
    assert db.scalar(select(func.count()).select_from(QuestionBankTransfer)) == 0
    _learner(client)
    a = client.get("/api/v1/media/analytics").json()  # backfill idempotent saat dibaca
    assert a["total_resources"] == 1 and a["levels_covered"] == [3]
    cat = client.get(f"{LM}/catalog", params={"level": 3}).json()
    assert len(cat["materials"]) == 1
    _login(client, "admin@example.com")
    lst = client.get(f"{QB}/records").json()
    assert lst["total"] == 1
    assert {k: v["status"] for k, v in lst["items"][0]["transfers"].items()} == {
        "learning_material": "transferred", "media_library": "transferred"}
    assert qb.backfill(db)["learning_material"] == 0


def test_legacy_publish_endpoint_creates_record_and_unpublish_withdraws(client, mock_ai, db):
    _admin(client)
    doc = upload_doc(client).json()
    mid = client.get(f"{CS}/by-file/document/{doc['id']}").json()["id"]
    job = _run(client, doc["id"])
    _approve_keyed(client, job["id"])
    client.patch(f"{CS}/items/{mid}", json={"jlpt_level": 2})
    assert client.post(f"{CS}/items/{mid}/publish").status_code == 200
    row = client.get(f"{QB}/records").json()["items"][0]
    assert row["transfers"]["learning_material"]["status"] == "transferred"
    client.post(f"{CS}/items/{mid}/unpublish")
    row = client.get(f"{QB}/records").json()["items"][0]
    assert row["transfers"]["learning_material"]["status"] == "not_transferred"


def test_learning_center_setup_count_mode_materials_and_search(client, mock_ai, db):
    """Learning Center terpadu: Learning Setup (mode, jumlah soal, materi terpilih) memakai katalog yang sama."""
    _admin(client)
    mid, rid, _ = _saved_item(client, level=2, title="N2 Bunpo Renshu")
    client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                         "idempotency_key": _key()})
    _learner(client)
    cat = client.get(f"{LM}/catalog", params={"level": 2}).json()
    m = cat["materials"][0]
    assert m["jlpt_level"] == 2 and m["source"] == "document" and m["file_type"] and m["published_at"]
    present = [c for c, n in cat["categories"].items() if n]
    assert all(cat["category_materials"][c] == 1 for c in present)
    # Pencarian server: daftar tersaring, jumlah kategori tetap
    miss = client.get(f"{LM}/catalog", params={"level": 2, "q": "tidak-ada-xyz"}).json()
    assert miss["materials"] == [] and miss["categories"] == cat["categories"]
    assert len(client.get(f"{LM}/catalog", params={"level": 2, "q": "bunpo"}).json()["materials"]) == 1

    total = sum(cat["categories"][c] for c in present)
    body = {"level": 2, "categories": present}
    assert client.post(f"{LM}/session/count", json=body).json() == {"matching": total, "materials": 1}
    assert client.post(f"{LM}/session/count", json={**body, "material_ids": [str(uuid.uuid4())]}).json()["matching"] == 0
    assert client.post(f"{LM}/session/count", json={**body, "material_ids": [mid]}).json()["matching"] == total
    # Review/Bookmarks: belum ada riwayat -> 0 soal, Start Learning ditolak
    assert client.post(f"{LM}/session/count", json={**body, "mode": "review"}).json()["matching"] == 0
    assert client.post(f"{LM}/session", json={**body, "mode": "bookmark"}).status_code == 422

    # Random + jumlah soal dihormati, tidak di-resume
    s1 = client.post(f"{LM}/session", json={**body, "mode": "random", "count": 1}).json()
    assert s1["total_questions"] == 1 and s1["resumed"] is False
    s2 = client.post(f"{LM}/session", json={**body, "mode": "random", "count": 1}).json()
    assert s2["resumed"] is False and s2["session_id"] != s1["session_id"]
    # Study dengan jumlah soal: resume hanya untuk pengaturan yang sama persis
    a = client.post(f"{LM}/session", json={**body, "count": 1, "material_ids": [mid]}).json()
    assert a["total_questions"] == 1
    assert client.post(f"{LM}/session", json={**body, "count": 1, "material_ids": [mid]}).json()["resumed"] is True
    assert client.post(f"{LM}/session", json={**body, "count": 2, "material_ids": [mid]}).json()["resumed"] is False
    assert client.post(f"{LM}/session", json={**body, "difficulty": [9]}).status_code == 422
