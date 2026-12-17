"""Cek koneksi object storage dan pasang aturan CORS bucket (upload langsung dari browser MANABI).

    python -m scripts.s3_setup            # cek + pasang CORS untuk CORS_ORIGINS
    python -m scripts.s3_setup --check    # hanya cek (tulis, baca, hapus objek uji)

Bucket tetap private. CORS hanya mengizinkan origin frontend MANABI untuk GET/HEAD (pemutar audio) dan
POST (form upload bertanda tangan).
"""
import argparse
import sys
import uuid

from app.core.config import get_settings
from app.services.storage import S3Storage, StorageError


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="hanya uji tulis/baca/hapus")
    args = ap.parse_args()
    s = get_settings()
    st = S3Storage(s)
    key = f"_healthcheck/{uuid.uuid4().hex}.txt"
    try:
        st._client.put_object(Bucket=st.bucket, Key=key, Body=b"ok")
        if st.get(key) != b"ok":
            raise StorageError("isi objek uji tidak cocok")
        st.delete(key)
    except Exception as e:  # noqa: BLE001 - laporkan apa pun ke operator
        print(f"GAGAL: object storage tidak bisa dipakai ({type(e).__name__}: {e})")
        return 1
    print(f"OK: bucket {st.bucket} bisa ditulis, dibaca, dan dihapus")
    if args.check:
        return 0
    rules = {"CORSRules": [{
        "AllowedOrigins": s.cors_origins,
        "AllowedMethods": ["GET", "HEAD", "POST"],
        "AllowedHeaders": ["*"],
        "ExposeHeaders": ["ETag", "Content-Length", "Content-Range", "Accept-Ranges"],
        "MaxAgeSeconds": 3600,
    }]}
    st._client.put_bucket_cors(Bucket=st.bucket, CORSConfiguration=rules)
    print(f"OK: CORS dipasang untuk {', '.join(s.cors_origins)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
