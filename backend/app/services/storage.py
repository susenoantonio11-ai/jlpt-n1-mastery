"""Penyimpanan file upload.

- local: disk lokal (development dan test). Tidak dipakai di Vercel karena disk function bersifat sementara.
- vercel_blob: Vercel Blob private store. Browser mengupload langsung ke Blob (client upload, token dari
  route Next.js /api/uploads/blob), lalu backend mendaftarkan dan membaca file lewat SDK `vercel-blob`.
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
    base = _SAFE.sub("_", filename.rsplit("/", 1)[-1])[-80:].strip("._") or "file"
    return base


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


_cache: dict[str, object] = {}


def get_storage(name: str | None = None):
    s = get_settings()
    name = name or s.resolved_storage_backend
    if name not in ("local", "vercel_blob"):
        raise StorageError("Penyimpanan file belum dikonfigurasi")
    if name not in _cache:
        _cache[name] = VercelBlobStorage() if name == "vercel_blob" else LocalStorage(s.storage_local_dir)
    return _cache[name]


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def tmp_cache_path(key: str) -> Path:
    """Cache file per instance function (/tmp) agar langkah berikutnya tidak mengunduh ulang."""
    d = Path(os.environ.get("TMPDIR", "/tmp")) / "jlpt-doc-cache"
    d.mkdir(parents=True, exist_ok=True)
    return d / hashlib.sha1(key.encode()).hexdigest()
