"""Pindahkan file lama (Vercel Blob atau disk lokal) ke object storage S3 VPS Awan, lalu rekonsiliasi.

    python -m scripts.migrate_storage_to_s3                 # dry-run: hanya hitung yang akan dipindah
    python -m scripts.migrate_storage_to_s3 --apply         # salin + verifikasi + ubah metadata ke s3
    python -m scripts.migrate_storage_to_s3 --orphans       # daftar objek bucket tanpa metadata (dry-run)
    python -m scripts.migrate_storage_to_s3 --orphans --apply --min-age-hours 24   # hapus objek yatim

Aturan aman:
- Sumber TIDAK pernah dihapus oleh skrip ini. Hapus manual setelah aplikasi terbukti jalan dengan s3.
- Key tetap sama (media/{user_id}/..., uploads/{user_id}/...), hanya storage_backend yang berubah.
- Setiap file diverifikasi (ukuran, dan sha256 untuk dokumen) sebelum metadata diubah. Satu file gagal
  tidak menghentikan file lain. Commit per file, jadi skrip aman dijalankan ulang.
- Ambil backup database dulu (deploy/backup.sh) sebelum --apply.
"""
import argparse
import hashlib
import sys
import tempfile
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import Document, MediaAsset
from app.services.storage import StorageError, get_storage

SOURCES = ("vercel_blob", "local")


def _sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def migrate(apply: bool) -> int:
    s3 = get_storage("s3")
    moved = failed = 0
    with SessionLocal() as db:
        rows = [(MediaAsset, r) for r in db.scalars(select(MediaAsset).where(MediaAsset.storage_backend.in_(SOURCES)))]
        rows += [(Document, r) for r in db.scalars(select(Document).where(Document.storage_backend.in_(SOURCES)))]
        total = sum((r.size_bytes or 0) for _, r in rows)
        print(f"{len(rows)} file akan dipindah ke s3 ({total / 1024 / 1024:.1f} MB)")
        if not apply:
            for model, r in rows[:50]:
                print(f"  [{model.__tablename__}] {r.storage_backend} {r.storage_key}")
            print("Dry-run. Tambahkan --apply untuk menjalankan.")
            return 0
        for model, r in rows:
            label = f"[{model.__tablename__}] {r.storage_key}"
            try:
                with tempfile.TemporaryDirectory() as tmp:
                    src = get_storage(r.storage_backend)
                    path = src.download_to(r.storage_key, Path(tmp) / "f")
                    size = path.stat().st_size
                    if r.size_bytes and size != r.size_bytes:
                        raise StorageError(f"ukuran sumber {size} != metadata {r.size_bytes}")
                    if model is Document and r.sha256 and _sha256(path) != r.sha256:
                        raise StorageError("sha256 sumber tidak cocok dengan metadata")
                    s3.upload_file(path, r.storage_key, r.mime_type)
                    if s3.head(r.storage_key)[0] != size:
                        raise StorageError("ukuran di s3 tidak cocok setelah upload")
                r.storage_backend = "s3"
                db.commit()
                moved += 1
                print(f"OK    {label}")
            except Exception as e:  # noqa: BLE001 - lanjutkan file berikutnya
                db.rollback()
                failed += 1
                print(f"GAGAL {label}: {type(e).__name__}: {e}")
    print(f"Selesai: {moved} dipindah, {failed} gagal")
    return 1 if failed else 0


def orphans(apply: bool, min_age_hours: int) -> int:
    """Objek di bucket yang tidak punya baris metadata (upload yang tidak didaftarkan, hapus yang gagal)."""
    s3 = get_storage("s3")
    with SessionLocal() as db:
        known = set(db.scalars(select(MediaAsset.storage_key).where(MediaAsset.storage_backend == "s3")))
        known |= set(db.scalars(select(Document.storage_key).where(Document.storage_backend == "s3",
                                                                    Document.deleted_at.is_(None))))
    cutoff = datetime.now(UTC) - timedelta(hours=min_age_hours)
    found = []
    for prefix in ("media/", "uploads/"):
        token = None
        while True:
            kw = {"Bucket": s3.bucket, "Prefix": prefix, **({"ContinuationToken": token} if token else {})}
            page = s3._client.list_objects_v2(**kw)
            for o in page.get("Contents", []):
                if o["Key"] not in known and o["LastModified"] < cutoff:
                    found.append(o)
            if not page.get("IsTruncated"):
                break
            token = page["NextContinuationToken"]
    print(f"{len(found)} objek yatim lebih tua dari {min_age_hours} jam "
          f"({sum(o['Size'] for o in found) / 1024 / 1024:.1f} MB)")
    for o in found:
        if apply:
            s3.delete(o["Key"])
        print(("hapus " if apply else "      ") + o["Key"])
    if not apply and found:
        print("Dry-run. Tambahkan --apply untuk menghapus.")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--orphans", action="store_true")
    ap.add_argument("--min-age-hours", type=int, default=24)
    a = ap.parse_args()
    return orphans(a.apply, a.min_age_hours) if a.orphans else migrate(a.apply)


if __name__ == "__main__":
    sys.exit(main())
