"""Learning Materials: upload -> materi otomatis (idempotent) -> filter level JLPT -> workspace berisi konten nyata."""
from app.models import MediaAsset
from tests.conftest import register_admin as register
from tests.test_imports import SAMPLE, _run, _upload as upload_doc, mock_ai  # noqa: F401
from tests.test_media import MP3, PNG, _upload as upload_media, local_storage  # noqa: F401

API = "/api/v1/learning-materials"


def _materials(client, **params):
    r = client.get(API, params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _folder(client, name, level=None):
    r = client.post("/api/v1/media/folders", json={"name": name, "jlpt_level": level})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_requires_login(client):
    assert client.get(API).status_code == 401


def test_upload_registers_material_once(client, mock_ai):
    register(client)
    doc = upload_doc(client).json()
    again = upload_doc(client, name="nama-lain.txt")  # file kembar = retry: tidak boleh jadi materi kedua
    assert again.status_code in (200, 201)
    out = _materials(client)
    assert out["total"] == 1
    m = out["items"][0]
    assert m["source"] == "document" and m["source_id"] == doc["id"]
    # Upload sukses belum berarti Ready
    assert m["status"] == "not_processed" and m["views"] == [] and m["status_reason"]
    # Daftar dibuka berulang kali tetap satu materi
    assert _materials(client)["total"] == 1


def test_document_ready_after_processing_and_quiz_session(client, mock_ai):
    register(client)
    doc = upload_doc(client).json()
    job = _run(client, doc["id"])
    m = _materials(client)["items"][0]
    # Ada teks halaman hasil ekstraksi: bisa dibaca walau soal belum di-approve
    assert m["status"] == "ready" and m["views"] == ["reader"]
    detail = client.get(f"{API}/{m['id']}").json()
    assert detail["pages"] and "彼は忙しい" in detail["pages"][0]["text"]
    assert "[[HALAMAN" not in detail["pages"][0]["text"] and detail["pages"][0]["page"] == 1

    items = client.get(f"/api/v1/imports/jobs/{job['id']}/candidates").json()["items"]
    keyed = [c["id"] for c in items if c["number"] in ("1", "2")]
    assert client.post("/api/v1/imports/candidates/approve", json={"ids": keyed}).json()["approved"] == 2
    m = _materials(client)["items"][0]
    assert m["views"] == ["quiz", "reader"] and m["gradable_count"] == 2

    s1 = client.post(f"{API}/{m['id']}/session", json={}).json()
    assert s1["resumed"] is False
    sess = client.get(f"/api/v1/practice/sessions/{s1['session_id']}").json()
    assert sess["total_questions"] == 2 and sess["instant_feedback"] is True
    # Start Learning lagi = lanjutkan sesi yang sama (tidak membuat sesi atau soal ganda)
    s2 = client.post(f"{API}/{m['id']}/session", json={}).json()
    assert s2 == {"session_id": s1["session_id"], "resumed": True}
    assert client.get(f"{API}/{m['id']}").json()["active_session_id"] == s1["session_id"]
    s3 = client.post(f"{API}/{m['id']}/session", json={"restart": True}).json()
    assert s3["session_id"] != s1["session_id"] and s3["resumed"] is False


def test_level_from_folder_or_user_never_from_filename(client, mock_ai):
    register(client)
    n1 = _folder(client, "JLPT N1", 1)
    mixed = _folder(client, "Campuran")
    client.post("/api/v1/imports/documents", files={"file": ("a.txt", SAMPLE.encode())}, data={"folder_id": n1})
    client.post("/api/v1/imports/documents", files={"file": ("N2 grammar.txt", (SAMPLE + "x").encode())},
                data={"folder_id": mixed})
    out = _materials(client)
    assert out["by_level"] == {"1": 1} and out["unassigned"] == 1
    by_title = {m["title"]: m for m in out["items"]}
    assert by_title["a.txt"]["jlpt_level"] == 1 and by_title["a.txt"]["level_source"] == "folder"
    assert by_title["a.txt"]["folder_path"] == "JLPT N1"
    # Nama file menyebut N2, tapi level tidak ditebak
    unassigned = by_title["N2 grammar.txt"]
    assert unassigned["jlpt_level"] is None and unassigned["level_source"] is None

    assert [m["title"] for m in _materials(client, level="1")["items"]] == ["a.txt"]
    assert _materials(client, level="2")["total"] == 0
    assert [m["title"] for m in _materials(client, level="unassigned")["items"]] == ["N2 grammar.txt"]

    # User mengonfirmasi level
    r = client.patch(f"{API}/{unassigned['id']}", json={"jlpt_level": 2})
    assert r.status_code == 200 and r.json()["jlpt_level"] == 2 and r.json()["level_source"] == "user"
    assert [m["title"] for m in _materials(client, level="2")["items"]] == ["N2 grammar.txt"]
    assert client.patch(f"{API}/{unassigned['id']}", json={"jlpt_level": 6}).status_code == 422
    assert _materials(client, q="campuran")["total"] == 1


def test_media_audio_material_and_progress_notes(client, local_storage, db):
    register(client)
    a = upload_media(client).json()
    upload_media(client, name="figure.png", data=PNG)  # gambar bukan materi belajar
    out = _materials(client)
    assert out["total"] == 1
    m = out["items"][0]
    assert m["source"] == "media" and m["file_type"] == "audio" and m["category"] == "listening"
    assert m["status"] == "not_processed"
    assert client.post(f"{API}/{m['id']}/session", json={}).status_code == 422

    # Transkrip tersedia -> Ready dengan view transkrip
    asset = db.get(MediaAsset, a["id"])
    asset.transcript_segments = [{"start": 0, "end": 2.5, "speaker": None, "text_ja": "こんにちは。"},
                                 {"start": 2.5, "end": 5, "speaker": None, "text_ja": "今日は雨です。"}]
    asset.transcript_vocab = [{"word": "雨", "reading": "あめ", "meaning_id": "hujan"}]
    db.commit()
    d = client.get(f"{API}/{m['id']}").json()
    assert d["status"] == "ready" and d["views"] == ["transcript"]
    assert d["sections"][0]["lines"][1]["text"] == "今日は雨です。"
    assert d["vocabulary"] == [{"word": "雨", "reading": "あめ", "meaning": "hujan"}]
    assert d["media_asset_id"] == a["id"] and d["last_opened_at"]

    r = client.patch(f"{API}/{m['id']}", json={"notes": "  ulang bagian 2  ",
                                               "progress": {"view": "transcript", "position": 1, "total": 1, "x": 9}})
    assert r.status_code == 200 and r.json()["progress_position"] == 1
    d = client.get(f"{API}/{m['id']}").json()
    assert d["notes"] == "ulang bagian 2" and "x" not in d["progress"]

    # Hapus file sumber -> materi ikut hilang (FK cascade), tidak ada materi yatim
    assert client.delete(f"/api/v1/media/assets/{a['id']}").status_code == 204
    assert _materials(client)["total"] == 0


def test_isolation_between_users(client, mock_ai):
    register(client)
    upload_doc(client)
    mid = _materials(client)["items"][0]["id"]
    client.post("/api/v1/auth/logout")
    register(client, email="other@example.com")
    assert _materials(client)["total"] == 0
    assert client.get(f"{API}/{mid}").status_code == 404
    assert client.patch(f"{API}/{mid}", json={"notes": "x"}).status_code == 404
