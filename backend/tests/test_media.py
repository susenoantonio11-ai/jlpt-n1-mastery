"""Media Library dan soal 聴解: folder, upload audio/gambar (storage lokal), stream dengan Range,
tempel ke soal, latihan listening hanya bila audio ada, isolasi antar user, registrasi Blob."""
import pytest

from app.core.config import get_settings
from app.services import storage as storage_mod
from tests.conftest import register_admin as register

MP3 = b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\x00" * 2000
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 100


@pytest.fixture
def local_storage(tmp_path, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "storage_backend", "local")
    monkeypatch.setattr(s, "storage_local_dir", str(tmp_path / "storage"))
    storage_mod._cache.clear()
    yield
    storage_mod._cache.clear()


def _upload(client, name="track01.mp3", data=MP3, **form):
    return client.post("/api/v1/media/assets/upload", files={"file": (name, data)}, data=form)


def _listening(client, **kw):
    body = {"category": "listening", "question_type": "課題理解", "stem_ja": "男の人はこのあと何をしますか。",
            "options": [{"text_ja": "1"}, {"text_ja": "2"}, {"text_ja": "3"}, {"text_ja": "4"}],
            "correct_position": 3, **kw}
    return client.post("/api/v1/questions", json=body)


def test_folders_and_upload(client, local_storage):
    register(client)
    f = client.post("/api/v1/media/folders", json={"name": "N1 2023 Juli"})
    assert f.status_code == 201, f.text
    fid = f.json()["id"]
    sub = client.post("/api/v1/media/folders", json={"name": "Mondai 1", "parent_id": fid}).json()
    assert client.post("/api/v1/media/folders", json={"name": "n1 2023 juli"}).status_code == 409
    a = _upload(client, folder_id=sub["id"], title="Mondai 1 no 1", duration_seconds="62.5")
    assert a.status_code == 201, a.text
    a = a.json()
    assert a["kind"] == "audio" and a["mime_type"] == "audio/mpeg" and a["title"] == "Mondai 1 no 1"
    img = _upload(client, name="ilustrasi.png", data=PNG)
    assert img.status_code == 201 and img.json()["kind"] == "image" and img.json()["folder_id"] is None

    root = client.get("/api/v1/media/browse").json()
    assert [x["name"] for x in root["folders"]] == ["N1 2023 Juli"] and root["folders"][0]["folder_count"] == 1
    assert [x["title"] for x in root["assets"]] == ["ilustrasi"]
    inner = client.get(f"/api/v1/media/browse?folder_id={sub['id']}").json()
    assert [p["name"] for p in inner["path"]] == ["N1 2023 Juli", "Mondai 1"]
    assert inner["assets"][0]["id"] == a["id"]
    # folder tidak kosong tidak bisa dihapus
    assert client.delete(f"/api/v1/media/folders/{sub['id']}").status_code == 409
    moved = client.patch(f"/api/v1/media/assets/{a['id']}", json={"move": True, "folder_id": None,
                                                                    "transcript_ja": "男：じゃあ、まず..."}).json()
    assert moved["folder_id"] is None and moved["transcript_ja"].startswith("男")
    assert client.delete(f"/api/v1/media/folders/{sub['id']}").status_code == 204


def test_upload_validation(client, local_storage):
    register(client)
    assert _upload(client, name="x.exe").status_code == 415
    # ekstensi mp3 tapi isinya bukan audio
    assert _upload(client, name="palsu.mp3", data=b"hello world, not audio").status_code == 422
    assert _upload(client, name="kosong.mp3", data=b"").status_code == 422


def test_stream_with_range(client, local_storage):
    register(client)
    a = _upload(client).json()
    full = client.get(f"/api/v1/media/assets/{a['id']}/file")
    assert full.status_code == 200 and full.content == MP3
    assert full.headers["content-type"] == "audio/mpeg"
    part = client.get(f"/api/v1/media/assets/{a['id']}/file", headers={"Range": "bytes=0-9"})
    assert part.status_code == 206 and part.content == MP3[:10]
    loc = client.get(f"/api/v1/media/assets/{a['id']}/locate").json()
    assert loc["storage_backend"] == "local" and loc["storage_key"].startswith("media/")


def test_listening_question_with_audio_and_practice(client, local_storage):
    register(client)
    audio = _upload(client).json()
    img = _upload(client, name="soal.png", data=PNG).json()
    # tanpa audio soal listening tetap bisa disimpan, tapi tidak masuk latihan
    _listening(client)
    avail = client.get("/api/v1/practice/availability").json()
    assert avail["by_category"].get("listening", 0) == 0
    assert _listening(client, audio_asset_id=img["id"]).status_code == 422  # gambar bukan audio
    client.patch(f"/api/v1/media/assets/{audio['id']}", json={"transcript_ja": "女：すみません..."})
    r = _listening(client, audio_asset_id=audio["id"], image_asset_id=img["id"])
    assert r.status_code == 201, r.text
    q = r.json()
    assert q["audio"]["id"] == audio["id"] and q["image"]["kind"] == "image" and q["has_audio"] is True
    assert client.get("/api/v1/media/browse").json()["assets"][0]["question_count"] == 1
    avail = client.get("/api/v1/practice/availability").json()
    assert avail["by_category"]["listening"] == 1
    s = client.post("/api/v1/practice/sessions", json={"mode": "learning", "count": 5,
                                                       "filters": {"categories": ["listening"]}})
    assert s.status_code == 201, s.text
    item = s.json()["items"][0]
    assert item["audio_asset_id"] == audio["id"] and item["transcript_ja"] is None
    opt = item["options"][2]["id"]
    after = client.post(f"/api/v1/practice/sessions/{s.json()['id']}/answers",
                        json={"question_id": item["question_id"], "option_id": opt}).json()
    revealed = next(i for i in after["items"] if i["question_id"] == item["question_id"])
    assert revealed["transcript_ja"] == "女：すみません..."
    # hapus audio: soal tetap ada, audio dilepas
    assert client.delete(f"/api/v1/media/assets/{audio['id']}").status_code == 204
    assert client.get(f"/api/v1/questions/{q['id']}").json()["audio"] is None


def test_media_is_private(client, local_storage):
    register(client)
    a = _upload(client).json()
    client.post("/api/v1/auth/logout")
    register(client, email="other@example.com")
    assert client.get(f"/api/v1/media/assets/{a['id']}/file").status_code == 404
    assert client.get(f"/api/v1/media/assets/{a['id']}/locate").status_code == 404
    assert client.delete(f"/api/v1/media/assets/{a['id']}").status_code == 404
    assert _listening(client, audio_asset_id=a["id"]).status_code == 404
    assert client.get("/api/v1/media/browse").json()["assets"] == []


def test_blob_register_checks_prefix(client, local_storage, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "storage_backend", "vercel_blob")
    storage_mod._cache.clear()
    register(client)
    me = client.get("/api/v1/users/me").json()
    calls = []

    class FakeBlob:
        name = "vercel_blob"

        def head(self, key):
            calls.append(key)
            return 1234, "audio/mpeg"

        def delete(self, key):
            calls.append(("del", key))

    monkeypatch.setitem(storage_mod._cache, "vercel_blob", FakeBlob())
    bad = client.post("/api/v1/media/assets/blob", json={"pathname": "media/someone-else/a.mp3", "filename": "a.mp3"})
    assert bad.status_code == 403
    ok = client.post("/api/v1/media/assets/blob", json={"pathname": f"media/{me['id']}/a-xyz.mp3", "filename": "a.mp3"})
    assert ok.status_code == 201, ok.text
    assert ok.json()["size_bytes"] == 1234 and ok.json()["kind"] == "audio"
    wrong = client.post("/api/v1/media/assets/blob", json={"pathname": f"media/{me['id']}/b.png", "filename": "b.png"})
    assert wrong.status_code == 422 and ("del", f"media/{me['id']}/b.png") in calls
