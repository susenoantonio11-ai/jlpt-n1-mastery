"""Choukai mengikuti alur Question Bank First:
Content Studio (audio + deteksi Mondai/soal + review) -> Save ke Question Bank -> Transfer to Learning Material
-> Listening Studio (katalog learner baca-saja) dan Transfer to Media Library (analitik).

Learner tidak pernah bisa memproses, mereview, atau mempublish, dan hanya melihat paket yang sudah dipublish."""
import uuid

from sqlalchemy import func, select

from app.models import Question
from app.models.choukai import ChoukaiAttempt
from tests.conftest import promote, register
from tests.test_choukai_api import N1_2015, _audio_with_transcript, local_storage  # noqa: F401
from tests.test_choukai_structure import build_exam

CS = "/api/v1/content-studio"
CK = "/api/v1/choukai"
QB = "/api/v1/question-bank"


def _login(client, email):
    client.post("/api/v1/auth/logout")
    assert client.post("/api/v1/auth/login", json={"email": email, "password": "Password123"}).status_code == 200


def _admin(client, email="admin@example.com"):
    register(client, email=email)
    promote(email)
    _login(client, email)


def _key():
    return f"test-{uuid.uuid4().hex}"


def _studio_item(client, db, skip=frozenset()):
    """Admin: audio + transkrip worker -> item Content Studio dengan level N1, kategori Listening, struktur Choukai."""
    tpl = client.post(f"{CK}/templates", json=N1_2015).json()
    segs, truth = build_exam(skip=set(skip))
    media = _audio_with_transcript(client, db, segs)
    mid = client.get(f"{CS}/by-file/media/{media['id']}").json()["id"]
    r = client.patch(f"{CS}/items/{mid}", json={"title": "JLPT N1 聴解 2015", "jlpt_level": 1,
                                                 "target_categories": ["listening"], "source_note": "JLPT 2015-12"})
    assert r.status_code == 200, r.text
    before = client.get(f"{CS}/items/{mid}").json()
    assert before["choukai"] is None
    assert any(c["id"] == "choukai_setup" and not c["blocking"] for c in before["checklist"])
    r = client.post(f"{CS}/items/{mid}/choukai", json={"template_id": tpl["id"]})
    assert r.status_code == 200, r.text
    # Idempotent: tidak membuat struktur kedua untuk audio yang sama
    assert client.post(f"{CS}/items/{mid}/choukai", json={"template_id": tpl["id"]}).json()["choukai"]["exam_id"] == \
        r.json()["choukai"]["exam_id"]
    return mid, r.json(), media, truth


def _keys(client, exam_id):
    exam = client.get(f"{CK}/exams/{exam_id}").json()
    ids = [q["id"] for s in exam["sections"] for q in s["questions"]]
    r = client.put(f"{CK}/exams/{exam_id}/keys", json={"keys": {i: 1 + k % 3 for k, i in enumerate(ids)}})
    assert r.status_code == 200, r.text


def test_question_bank_first_publication_to_listening_studio(client, local_storage, db):
    _admin(client)
    mid, item, media, _ = _studio_item(client, db)
    ck = item["choukai"]
    assert ck["status"] == "published" and ck["detected_questions"] == 36 and ck["question_bank_count"] == 36
    gate = {c["id"]: c for c in item["checklist"]}
    assert gate["choukai"]["ok"] and gate["choukai"]["blocking"]
    exam_id = ck["exam_id"]
    _keys(client, exam_id)

    # Save -> Question Bank. Belum terlihat di Listening Studio, tetapi sebarannya langsung ada di Media Library.
    r = client.post(f"{CS}/items/{mid}/save")
    assert r.status_code == 200, r.text
    rid = r.json()["record_id"]
    register(client, email="learner@example.com")
    _login(client, "learner@example.com")
    assert client.get(f"{CK}/catalog").json() == {"items": [], "total": 0, "levels": {}}
    assert client.get(f"{CK}/catalog/{exam_id}").status_code == 404
    assert client.get(f"{CK}/exams/{exam_id}/learning").status_code == 404
    assert client.post(f"{CK}/exams/{exam_id}/attempts", json={"mode": "exam"}).status_code == 404
    assert client.get("/api/v1/media/analytics").json()["total_resources"] == 1  # cermin otomatis

    # Publish dari Question Bank ke Learning Material (transfer eksplisit). Media Library sudah tersinkron.
    _login(client, "admin@example.com")
    out = client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                               "idempotency_key": _key()}).json()
    assert out["transferred"] == 1, out
    out = client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "media_library",
                                               "idempotency_key": _key()}).json()
    assert out["results"][0]["status"] == "transferred", out

    _login(client, "learner@example.com")
    cat = client.get(f"{CK}/catalog").json()
    assert cat["total"] == 1 and cat["levels"] == {"1": 1}
    it = cat["items"][0]
    assert it["id"] == exam_id and it["material_id"] == mid and it["question_bank_record_id"] == rid
    assert it["title"] == "JLPT N1 聴解 2015" and it["jlpt_level"] == 1 and it["source_label"] == "JLPT 2015-12"
    assert it["mondai_count"] == 5 and it["question_count"] == 36 and it["keyed_count"] == 36
    assert it["status"] == "published" and it["question_bank_version"] >= 1
    assert client.get(f"{CK}/catalog", params={"level": 2}).json()["total"] == 0
    assert client.get(f"{CK}/catalog", params={"q": "2015"}).json()["total"] == 1
    assert client.get(f"{CK}/catalog", params={"q": "tidak-ada"}).json()["total"] == 0
    ws = client.get(f"{CK}/catalog/{exam_id}")
    assert ws.status_code == 200
    assert [m["question_count"] for m in ws.json()["mondai"]] == [6, 7, 6, 14, 3]
    for leak in ("correct_option", "explanation", "storage_key", "segments", "transcript"):
        assert leak not in ws.text and leak not in client.get(f"{CK}/catalog").text
    # Audio asli boleh diputar learner (materi published), satu file untuk semua soal
    assert client.get(f"/api/v1/media/assets/{media['id']}/file").status_code in (200, 307)

    # Learning Mode dan Exam Mode memakai mesin yang sama
    assert client.get(f"{CK}/exams/{exam_id}/learning").status_code == 200
    ev = client.get(f"{CK}/exams/{exam_id}/exam").json()
    assert len(ev["questions"]) == 36 and "correct_option" not in str(ev)
    a = client.post(f"{CK}/exams/{exam_id}/attempts", json={"mode": "exam"}).json()
    q0 = ev["questions"][0]["id"]
    assert client.patch(f"{CK}/attempts/{a['id']}", json={"responses": [{"question_id": q0, "selected_option": 1}]}
                        ).status_code == 200
    done = client.post(f"{CK}/attempts/{a['id']}/submit").json()
    assert done["status"] == "submitted" and done["result"]["correct"] == 1
    assert client.get(f"{CK}/catalog").json()["items"][0]["exam_attempts"] == 1

    # Media Library hanya agregat, menghitung soal 聴解 dari paket yang ditransfer
    an = client.get("/api/v1/media/analytics").json()
    assert an["total_resources"] == 1
    assert next(g for g in an["by_group"] if g["group"] == "listening")["questions"] == 36

    # Unpublish (withdraw) dari Question Bank: hilang dari Listening Studio, riwayat learner tetap ada
    _login(client, "admin@example.com")
    out = client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "learning_material",
                                                "idempotency_key": _key(), "action": "withdraw"}).json()
    assert out["results"][0]["outcome"] == "withdrawn"
    _login(client, "learner@example.com")
    assert client.get(f"{CK}/catalog").json()["total"] == 0
    assert client.get(f"{CK}/exams/{exam_id}/learning").status_code == 404
    assert db.scalar(select(func.count()).select_from(ChoukaiAttempt)) == 1
    assert client.get(f"{CK}/attempts/{a['id']}").status_code == 200   # sesi milik user tetap bisa dibuka


def test_edit_after_publish_marks_destinations_outdated(client, local_storage, db):
    _admin(client)
    mid, item, _, _ = _studio_item(client, db)
    exam_id = item["choukai"]["exam_id"]
    _keys(client, exam_id)
    rid = client.post(f"{CS}/items/{mid}/save").json()["record_id"]
    for dest in ("learning_material", "media_library"):
        client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": dest, "idempotency_key": _key()})
    exam = client.get(f"{CK}/exams/{exam_id}").json()
    q = exam["sections"][0]["questions"][0]
    r = client.patch(f"/api/v1/choukai/questions/{q['id']}", json={"explanation": "Pembahasan baru"})
    assert r.status_code == 200
    rec = client.get(f"{QB}/records/{rid}").json()
    assert rec["version"] == 2
    assert {d: s["status"] for d, s in rec["transfers"].items()} == {"learning_material": "outdated",
                                                                    "media_library": "outdated"}
    # Re-sync per tujuan, tanpa duplikat soal
    out = client.post(f"{QB}/transfers", json={"record_ids": [rid], "destination": "media_library",
                                                "idempotency_key": _key()}).json()
    assert out["results"][0]["outcome"] == "resynced"
    rec = client.get(f"{QB}/records/{rid}").json()
    assert rec["transfers"]["media_library"]["status"] == "transferred"
    assert rec["transfers"]["learning_material"]["status"] == "outdated"
    assert db.scalar(select(func.count()).select_from(Question).where(Question.deleted_at.is_(None))) == 36


def test_incomplete_structure_blocks_save(client, local_storage, db):
    _admin(client)
    mid, item, _, _ = _studio_item(client, db, skip={(1, 3)})
    assert item["choukai"]["status"] == "needs_review" and item["choukai"]["review_count"] >= 1
    gate = {c["id"]: c for c in item["checklist"]}
    assert not gate["choukai"]["ok"] and gate["choukai"]["blocking"]
    r = client.post(f"{CS}/items/{mid}/save")
    assert r.status_code == 422 and r.json()["error"]["code"] == "save_gate"
    assert any("Choukai" in c for c in r.json()["error"]["checks"])


def test_learner_cannot_process_review_or_publish(client, local_storage, db):
    _admin(client)
    mid, item, media, _ = _studio_item(client, db)
    exam_id = item["choukai"]["exam_id"]
    qid = client.get(f"{CK}/exams/{exam_id}").json()["sections"][0]["questions"][0]["id"]
    register(client, email="learner@example.com")
    _login(client, "learner@example.com")
    calls = [
        ("get", f"{CK}/exams", None), ("get", f"{CK}/exams/{exam_id}", None), ("get", f"{CK}/templates", None),
        ("post", f"{CK}/exams", {"media_id": media["id"]}), ("post", f"{CK}/enroll", None),
        ("post", f"{CK}/exams/{exam_id}/detect", {}), ("post", f"{CK}/exams/{exam_id}/retry", None),
        ("post", f"{CK}/exams/{exam_id}/accept-review", None), ("post", f"{CK}/exams/{exam_id}/publish", None),
        ("post", f"{CK}/exams/{exam_id}/unpublish", None), ("delete", f"{CK}/exams/{exam_id}", None),
        ("put", f"{CK}/exams/{exam_id}/keys", {"keys": {}}), ("patch", f"{CK}/questions/{qid}", {"explanation": "x"}),
        ("get", f"{CK}/exams/{exam_id}/pdf", None),
        ("post", f"{CK}/exams/{exam_id}/pdf", {"document_id": str(uuid.uuid4())}),
        ("post", f"{CS}/items/{mid}/choukai", {}), ("post", f"{CS}/items/{mid}/save", None),
        ("post", f"{CS}/items/{mid}/process", {"rights_confirmed": True}),
    ]
    for method, path, body in calls:
        r = getattr(client, method)(path, **({"json": body} if body is not None else {}))
        assert r.status_code == 403, (method, path, r.status_code)
    assert client.get(f"{CK}/catalog").status_code == 200
