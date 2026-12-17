"""Penyimpanan file upload. Postgres hanya menyimpan metadata (storage_backend + storage_key), isi file di sini.

- s3: object storage S3-compatible di VPS Awan (MinIO dan sejenisnya). Target produksi. Browser mengupload
  langsung ke bucket memakai form POST bertanda tangan (presigned POST, ukuran dan tipe dibatasi policy),
  lalu mendaftarkan file ke backend. File dibaca browser dan worker lewat URL GET bertanda tangan berumur pendek
  yang dibuat backend setelah cek hak akses. Bucket tetap private.
- local: disk lokal. Hanya untuk development dan test (ditolak di production).
- vercel_blob: Vercel Blob private store. Hanya untuk masa transisi, file lama dipindah ke s3 dengan
  `python -m scripts.migrate_storage_to_s3`.
"""
import hashlib
import os
import re
import uuid
from pathlib import Path

from app.core.config import get_settings

_SAFE = re.compile(r"[^A-Za-z0-9._-]+")


class StorageError(RuntimeError):
    pass


def safe_name(filename: str) -> str:
    """Nama ASCII aman untuk key storage. Ekstensi dipertahankan walau nama aslinya huruf Jepang."""
    name = filename.replace("\\", "/").rsplit("/", 1)[-1]
    stem, dot, ext = name.rpartition(".")
    if not dot:
        stem, ext = name, ""
    ext = _SAFE.sub("", ext)[:10].lower()
    stem = _SAFE.sub("_", stem).strip("._-")[-70:] or "file"
    return f"{stem}.{ext}" if ext else stem


def user_prefix(user_id: uuid.UUID) -> str:
    return f"uploads/{user_id}/"


def media_prefix(user_id: uuid.UUID) -> str:
    """Folder Blob untuk Media Library (audio dan gambar), terpisah dari dokumen import."""
    return f"media/{user_id}/"


class LocalStorage:
    name = "local"

    def __init__(self, root: str):
        self.root = Path(root).resolve()

    def _path(self, key: str) -> Path:
        p = (self.root / key).resolve()
        if self.root not in p.parents:
            raise StorageError("Path tidak valid")
        return p

    def put(self, user_id: uuid.UUID, filename: str, data: bytes, prefix: str | None = None) -> str:
        key = f"{prefix or user_prefix(user_id)}{uuid.uuid4().hex[:12]}-{safe_name(filename)}"
        p = self._path(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(data)
        return key

    def path_of(self, key: str) -> Path:
        p = self._path(key)
        if not p.is_file():
            raise StorageError("File tidak ditemukan di storage")
        return p

    def get(self, key: str) -> bytes:
        try:
            return self._path(key).read_bytes()
        except FileNotFoundError as e:
            raise StorageError("File tidak ditemukan di storage") from e

    def download_to(self, key: str, dst: Path) -> Path:
        import shutil
        shutil.copyfile(self.path_of(key), dst)
        return dst

    def delete(self, key: str) -> None:
        try:
            self._path(key).unlink()
        except FileNotFoundError:
            pass


class VercelBlobStorage:
    name = "vercel_blob"

    def put(self, user_id: uuid.UUID, filename: str, data: bytes, prefix: str | None = None) -> str:
        from vercel.blob.sync import put_blob
        res = put_blob(f"{prefix or user_prefix(user_id)}{safe_name(filename)}", data, access="private", add_random_suffix=True)
        return res.pathname

    def head(self, key: str) -> tuple[int, str | None]:
        """(ukuran byte, content type) tanpa mengunduh isi file."""
        from vercel.blob.sync import BlobError, head_blob
        try:
            r = head_blob(key)
        except BlobError as e:
            raise StorageError(f"File tidak ditemukan di Blob: {type(e).__name__}") from e
        return r.size, r.content_type

    def get(self, key: str) -> bytes:
        from vercel.blob.sync import BlobError, get_blob
        try:
            return get_blob(key, access="private").body
        except BlobError as e:
            raise StorageError(f"Gagal membaca file dari Blob: {type(e).__name__}") from e

    def download_to(self, key: str, dst: Path) -> Path:
        """Unduh bertahap ke file (dipakai worker) agar video besar tidak dimuat utuh ke RAM."""
        from vercel.blob.sync import BlobError, stream_blob
        try:
            with stream_blob(key, access="private") as dl, open(dst, "wb") as f:
                for chunk in dl:
                    f.write(chunk)
        except BlobError as e:
            raise StorageError(f"Gagal mengunduh file dari Blob: {type(e).__name__}") from e
        return dst

    def delete(self, key: str) -> None:
        from vercel.blob.sync import BlobError, delete_blob
        try:
            delete_blob(key)
        except BlobError:
            pass


def new_key(prefix: str, filename: str) -> str:
    """Key unik di dalam prefix milik user. Nama asli disimpan terpisah di Postgres."""
    return f"{prefix}{uuid.uuid4().hex[:16]}-{safe_name(filename)}"


class S3Storage:
    """Object storage S3-compatible (VPS Awan). Semua operasi memakai bucket private."""
    name = "s3"

    def __init__(self, settings=None):
        s = settings or get_settings()
        if not (s.s3_bucket and s.s3_endpoint_url):
            raise StorageError("Object storage S3 belum dikonfigurasi")
        self.bucket = s.s3_bucket
        self.get_ttl = s.s3_presign_get_seconds
        self.upload_ttl = s.s3_presign_upload_seconds
        self._client = self._make(s, s.s3_endpoint_url)
        # URL presigned ditandatangani untuk host publik (browser/worker), bukan host internal docker
        public = s.s3_public_endpoint_url or s.s3_endpoint_url
        self._signer = self._client if public == s.s3_endpoint_url else self._make(s, public)

    @staticmethod
    def _make(s, endpoint: str):
        import boto3
        from botocore.config import Config
        return boto3.client(
            "s3", endpoint_url=endpoint, region_name=s.s3_region,
            aws_access_key_id=s.s3_access_key_id.get_secret_value() if s.s3_access_key_id else None,
            aws_secret_access_key=s.s3_secret_access_key.get_secret_value() if s.s3_secret_access_key else None,
            config=Config(signature_version="s3v4", s3={"addressing_style": "path" if s.s3_force_path_style else "auto"},
                          retries={"max_attempts": 3, "mode": "standard"}, connect_timeout=10, read_timeout=60),
        )

    @staticmethod
    def _missing(e: Exception) -> bool:
        code = str(getattr(e, "response", {}).get("Error", {}).get("Code", ""))
        return code in ("404", "NoSuchKey", "NotFound")

    def put(self, user_id: uuid.UUID, filename: str, data: bytes, prefix: str | None = None,
            content_type: str | None = None) -> str:
        from botocore.exceptions import BotoCoreError, ClientError
        key = new_key(prefix or user_prefix(user_id), filename)
        try:
            self._client.put_object(Bucket=self.bucket, Key=key, Body=data,
                                    ContentType=content_type or "application/octet-stream")
        except (BotoCoreError, ClientError) as e:
            raise StorageError(f"Gagal menyimpan file ke object storage: {type(e).__name__}") from e
        return key

    def head(self, key: str) -> tuple[int, str | None]:
        from botocore.exceptions import BotoCoreError, ClientError
        try:
            r = self._client.head_object(Bucket=self.bucket, Key=key)
        except (BotoCoreError, ClientError) as e:
            raise StorageError(f"File tidak ditemukan di object storage: {type(e).__name__}") from e
        return int(r["ContentLength"]), r.get("ContentType")

    def get(self, key: str) -> bytes:
        from botocore.exceptions import BotoCoreError, ClientError
        try:
            return self._client.get_object(Bucket=self.bucket, Key=key)["Body"].read()
        except (BotoCoreError, ClientError) as e:
            raise StorageError(f"Gagal membaca file dari object storage: {type(e).__name__}") from e

    def read_head(self, key: str, n: int = 64) -> bytes:
        """Beberapa byte pertama (range GET) untuk cek magic bytes tanpa mengunduh seluruh file."""
        from botocore.exceptions import BotoCoreError, ClientError
        try:
            return self._client.get_object(Bucket=self.bucket, Key=key, Range=f"bytes=0-{n - 1}")["Body"].read()
        except (BotoCoreError, ClientError) as e:
            raise StorageError(f"Gagal membaca file dari object storage: {type(e).__name__}") from e

    def download_to(self, key: str, dst: Path) -> Path:
        """Unduh bertahap ke file (worker, migrasi) agar file besar tidak dimuat utuh ke RAM."""
        from botocore.exceptions import BotoCoreError, ClientError
        try:
            self._client.download_file(self.bucket, key, str(dst))
        except (BotoCoreError, ClientError) as e:
            raise StorageError(f"Gagal mengunduh file dari object storage: {type(e).__name__}") from e
        return dst

    def upload_file(self, src: Path, key: str, content_type: str | None = None) -> None:
        from botocore.exceptions import BotoCoreError, ClientError
        try:
            self._client.upload_file(str(src), self.bucket, key,
                                     ExtraArgs={"ContentType": content_type or "application/octet-stream"})
        except (BotoCoreError, ClientError) as e:
            raise StorageError(f"Gagal mengunggah file ke object storage: {type(e).__name__}") from e

    def delete(self, key: str) -> None:
        from botocore.exceptions import BotoCoreError, ClientError
        try:
            self._client.delete_object(Bucket=self.bucket, Key=key)
        except (BotoCoreError, ClientError) as e:
            if not self._missing(e):
                raise StorageError(f"Gagal menghapus file dari object storage: {type(e).__name__}") from e

    def presign_get(self, key: str, filename: str | None = None, mime: str | None = None,
                    ttl: int | None = None, attachment: bool = False) -> str:
        params: dict = {"Bucket": self.bucket, "Key": key, "ResponseCacheControl": "private, no-store"}
        if mime:
            params["ResponseContentType"] = mime
        if filename:
            from urllib.parse import quote
            disp = "attachment" if attachment else "inline"
            params["ResponseContentDisposition"] = f"{disp}; filename*=UTF-8''{quote(safe_name(filename))}"
        return self._signer.generate_presigned_url("get_object", Params=params, ExpiresIn=ttl or self.get_ttl)

    def presign_upload(self, key: str, mime: str, max_bytes: int, ttl: int | None = None) -> dict:
        """Form POST bertanda tangan: browser hanya boleh menulis key ini, dengan tipe dan batas ukuran ini.

        Field "bucket" ikut dikirim karena policy boto3 selalu memuat syarat bucket, dan Garage menolak form
        yang tidak membawa nilainya (400 "Key 'bucket' is required in policy"). AWS S3 juga menerimanya.
        """
        return self._signer.generate_presigned_post(
            self.bucket, key, Fields={"Content-Type": mime, "bucket": self.bucket},
            Conditions=[{"Content-Type": mime}, ["content-length-range", 1, max_bytes]],
            ExpiresIn=ttl or self.upload_ttl,
        )


_cache: dict[str, object] = {}

BACKENDS = ("local", "vercel_blob", "s3")


def get_storage(name: str | None = None):
    s = get_settings()
    name = name or s.resolved_storage_backend
    if name not in BACKENDS:
        raise StorageError("Penyimpanan file belum dikonfigurasi")
    if name not in _cache:
        if name == "s3":
            _cache[name] = S3Storage(s)
        elif name == "vercel_blob":
            _cache[name] = VercelBlobStorage()
        else:
            _cache[name] = LocalStorage(s.storage_local_dir)
    return _cache[name]


def reset_storage_cache() -> None:
    _cache.clear()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def tmp_cache_path(key: str) -> Path:
    """Cache file per instance function (/tmp) agar langkah berikutnya tidak mengunduh ulang."""
    d = Path(os.environ.get("TMPDIR", "/tmp")) / "jlpt-doc-cache"
    d.mkdir(parents=True, exist_ok=True)
    return d / hashlib.sha1(key.encode()).hexdigest()
