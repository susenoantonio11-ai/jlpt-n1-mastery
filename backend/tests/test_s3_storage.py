"""Object storage S3-compatible (VPS Awan): upload langsung browser -> bucket lewat form POST bertanda tangan,
registrasi metadata ke Postgres, URL GET bertanda tangan untuk browser dan worker, dan penghapusan file.

Memakai server S3 tiruan (moto) di localhost sehingga alur HTTP-nya sama dengan MinIO sungguhan."""
import httpx
from pydantic import SecretStr
import pytest
from moto.server import ThreadedMotoServer

from app.core.config import get_settings
from app.services import storage as storage_mod
from app.services.storage import S3Storage
from tests.conftest import register_admin as register

MP3 = b"ID3\x04\x00\x00\x00\x00\x00\x00" + b"\x00" * 2000
BUCKET = "manabi-files"


@pytest.fixture(scope="module")
def s3_server():
    server = ThreadedMotoServer(ip_address="127.0.0.1", port=0, verbose=False)
    server.start()
    host, port = server.get_host_and_port()
    yield f"http://{host}:{port}"
    server.stop()


@pytest.fixture
def s3(s3_server, monkeypatch):
    s = get_settings()
    for k, v in {"storage_backend": "s3", "s3_endpoint_url": s3_server, "s3_public_endpoint_url": s3_server,
                 "s3_bucket": BUCKET, "s3_access_key_id": SecretStr("test"), "s3_secret_access_key": SecretStr("test")}.items():
        monkeypatch.setattr(s, k, v)
    storage_mod.reset_storage_cache()
    st = storage_mod.get_storage("s3")
    st._client.create_bucket(Bucket=BUCKET)
    yield st
    for obj in st._client.list_objects_v2(Bucket=BUCKET).get("Contents", []):
        st._client.delete_object(Bucket=BUCKET, Key=obj["Key"])
    st._client.delete_bucket(Bucket=BUCKET)
    storage_mod.reset_storage_cache()


def _keys(st: S3Storage) -> list[str]:
    return [o["Key"] for o in st._client.list_objects_v2(Bucket=BUCKET).get("Contents", [])]


def _browser_upload(form: dict, name: str, data: bytes) -> httpx.Response:
    """Meniru browser: kirim fields form bertanda tangan + file langsung ke bucket."""
    return httpx.post(form["url"], data=form["fields"], files={"file": (name, data)})


def test_presign_upload_register_play_delete(client, s3):
    register(client)
    me = client.get("/api/v1/users/me").json()
    assert client.get("/api/v1/imports/config").json()["upload_mode"] == "s3"

    form = client.post("/api/v1/uploads/presign", json={"scope": "media", "filename": "第1回 聴解.mp3",
                                                         "size_bytes": len(MP3)})
    assert form.status_code == 200, form.text
    form = form.json()
    assert form["key"].startswith(f"media/{me['id']}/") and form["fields"]["key"] == form["key"]
    assert form["fields"]["Content-Type"] == "audio/mpeg" and form["max_bytes"] == 150 * 1024 * 1024
    up = _browser_upload(form, "a.mp3", MP3)
    assert up.status_code in (200, 201, 204), up.text

    asset = client.post("/api/v1/media/assets/blob", json={"pathname": form["key"], "filename": "第1回 聴解.mp3",
                                                            "duration_seconds": 12.5})
    assert asset.status_code == 201, asset.text
    a = asset.json()
    assert a["kind"] == "audio" and a["size_bytes"] == len(MP3)
    # key yang sama tidak bisa didaftarkan dua kali
    again = client.post("/api/v1/media/assets/blob", json={"pathname": form["key"], "filename": "x.mp3"})
    assert again.status_code == 409

    loc = client.get(f"/api/v1/media/assets/{a['id']}/locate").json()
    assert loc["storage_backend"] == "s3" and loc["url"].startswith(s3.bucket and get_settings().s3_public_endpoint_url)
    assert "X-Amz-Signature" in loc["url"]
    got = httpx.get(loc["url"])
    assert got.status_code == 200 and got.content == MP3
    assert got.headers["content-type"] == "audio/mpeg"
    # Range untuk seek audio
    part = httpx.get(loc["url"], headers={"Range": "bytes=0-2"})
    assert part.status_code == 206 and part.content == b"ID3"

    # user lain tidak bisa melihat lokasi file
    register(client, email="other@example.com")
    assert client.get(f"/api/v1/media/assets/{a['id']}/locate").status_code == 404
    client.post("/api/v1/auth/login", json={"email": "user@example.com", "password": "Password123"})

    assert client.delete(f"/api/v1/media/assets/{a['id']}").status_code == 204
    assert form["key"] not in _keys(s3)


def test_register_rejects_foreign_path_and_fake_content(client, s3):
    register(client)
    me = client.get("/api/v1/users/me").json()
    foreign = client.post("/api/v1/media/assets/blob", json={"pathname": "media/someone-else/a.mp3", "filename": "a.mp3"})
    assert foreign.status_code == 403
    missing = client.post("/api/v1/media/assets/blob", json={"pathname": f"media/{me['id']}/none.mp3", "filename": "a.mp3"})
    assert missing.status_code == 404

    form = client.post("/api/v1/uploads/presign", json={"scope": "media", "filename": "fake.mp3", "size_bytes": 10}).json()
    assert _browser_upload(form, "fake.mp3", b"<html>not audio").status_code in (200, 201, 204)
    bad = client.post("/api/v1/media/assets/blob", json={"pathname": form["key"], "filename": "fake.mp3"})
    assert bad.status_code == 422
    assert form["key"] not in _keys(s3)  # file palsu langsung dihapus dari bucket


def test_presign_validation(client, s3):
    register(client)
    big = client.post("/api/v1/uploads/presign", json={"scope": "media", "filename": "a.mp3",
                                                        "size_bytes": 151 * 1024 * 1024})
    assert big.status_code == 413
    exe = client.post("/api/v1/uploads/presign", json={"scope": "media", "filename": "a.exe", "size_bytes": 10})
    assert exe.status_code == 415
    doc = client.post("/api/v1/uploads/presign", json={"scope": "document", "filename": "a.exe", "size_bytes": 10})
    assert doc.status_code == 422
    client.cookies.clear()
    assert client.post("/api/v1/uploads/presign", json={"scope": "media", "filename": "a.mp3",
                                                        "size_bytes": 10}).status_code == 401


def test_presign_policy_locks_key_type_and_size(s3):
    """Batas ukuran, tipe, dan key dikunci policy yang ditandatangani, jadi bucket menolak file di luar itu."""
    import base64
    import json
    form = s3.presign_upload("media/x/limit.png", "image/png", max_bytes=10)
    policy = json.loads(base64.b64decode(form["fields"]["policy"]))
    conds = policy["conditions"]
    assert ["content-length-range", 1, 10] in conds
    assert {"Content-Type": "image/png"} in conds and {"key": "media/x/limit.png"} in conds
    assert {"bucket": BUCKET} in conds
    assert form["fields"]["bucket"] == BUCKET  # Garage mewajibkan field bucket di form


def test_document_upload_via_s3(client, s3):
    register(client)
    me = client.get("/api/v1/users/me").json()
    text = "第1課\n語彙: 勉強(べんきょう) belajar\n".encode()
    form = client.post("/api/v1/uploads/presign", json={"scope": "document", "filename": "catatan.txt",
                                                         "size_bytes": len(text)}).json()
    assert form["key"].startswith(f"uploads/{me['id']}/")
    assert _browser_upload(form, "catatan.txt", text).status_code in (200, 201, 204)
    res = client.post("/api/v1/imports/documents/blob", json={"pathname": form["key"], "filename": "catatan.txt"})
    assert res.status_code == 201, res.text
    doc_id = res.json()["id"]
    assert client.delete(f"/api/v1/imports/documents/{doc_id}").status_code == 204
    assert form["key"] not in _keys(s3)


def test_presign_disabled_without_s3(client, monkeypatch, tmp_path):
    s = get_settings()
    monkeypatch.setattr(s, "storage_backend", "local")
    register(client)
    res = client.post("/api/v1/uploads/presign", json={"scope": "media", "filename": "a.mp3", "size_bytes": 10})
    assert res.status_code == 400


def test_storage_primitives(s3, tmp_path):
    import uuid
    key = s3.put(uuid.uuid4(), "クロップ.png", b"\x89PNG\r\n\x1a\nabc", prefix="media/u/", content_type="image/png")
    assert key.startswith("media/u/") and key.endswith(".png")
    assert s3.head(key) == (11, "image/png")
    assert s3.read_head(key, 4) == b"\x89PNG"
    assert s3.get(key) == b"\x89PNG\r\n\x1a\nabc"
    dst = s3.download_to(key, tmp_path / "x.bin")
    assert dst.read_bytes() == b"\x89PNG\r\n\x1a\nabc"
    url = s3.presign_get(key, filename="クロップ.png", mime="image/png", attachment=True)
    r = httpx.get(url)
    assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
    s3.delete(key)
    s3.delete(key)  # menghapus yang sudah tidak ada tidak error
    with pytest.raises(storage_mod.StorageError):
        s3.head(key)


def test_presigned_url_uses_public_host(s3_server, monkeypatch):
    s = get_settings()
    for k, v in {"s3_endpoint_url": "http://minio:9000", "s3_public_endpoint_url": "https://files.example.com",
                 "s3_bucket": BUCKET, "s3_access_key_id": SecretStr("test"), "s3_secret_access_key": SecretStr("test")}.items():
        monkeypatch.setattr(s, k, v)
    st = S3Storage(s)
    assert st.presign_get("media/u/a.mp3").startswith(f"https://files.example.com/{BUCKET}/media/u/a.mp3?")
    assert st.presign_upload("media/u/a.mp3", "audio/mpeg", 100)["url"].startswith("https://files.example.com/")


def test_migrate_local_files_to_s3_and_orphans(client, s3, monkeypatch, tmp_path):
    """File lama di storage lokal disalin ke s3 dengan key sama, metadata pindah ke s3, sumber tidak dihapus."""
    from scripts import migrate_storage_to_s3 as mig
    s = get_settings()
    monkeypatch.setattr(s, "storage_backend", "local")
    monkeypatch.setattr(s, "storage_local_dir", str(tmp_path / "storage"))
    storage_mod._cache.pop("local", None)
    register(client)
    up = client.post("/api/v1/media/assets/upload", files={"file": ("lama.mp3", MP3)})
    assert up.status_code == 201, up.text
    aid = up.json()["id"]
    monkeypatch.setattr(s, "storage_backend", "s3")

    assert mig.migrate(apply=False) == 0
    assert client.get(f"/api/v1/media/assets/{aid}/locate").json()["storage_backend"] == "local"
    assert mig.migrate(apply=True) == 0
    loc = client.get(f"/api/v1/media/assets/{aid}/locate").json()
    assert loc["storage_backend"] == "s3" and httpx.get(loc["url"]).content == MP3
    assert (tmp_path / "storage" / loc["storage_key"]).exists()  # sumber tetap ada
    assert mig.migrate(apply=True) == 0  # dijalankan ulang: tidak ada yang dipindah lagi

    s3._client.put_object(Bucket=BUCKET, Key="media/x/yatim.mp3", Body=b"x")
    assert mig.orphans(apply=True, min_age_hours=0) == 0
    keys = _keys(s3)
    assert "media/x/yatim.mp3" not in keys and loc["storage_key"] in keys
