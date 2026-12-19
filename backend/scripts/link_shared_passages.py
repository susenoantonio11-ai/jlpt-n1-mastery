"""Tautkan data lama ke bacaan bersama 読解 (reading_passages). Default DRY-RUN: semua perubahan di-rollback dan hanya
laporan yang dicetak. Idempotent: soal yang sudah tertaut dilewati, screening ulang memberi hasil sama.

    docker exec manabi-backend-prod python -m scripts.link_shared_passages              # dry-run, laporan ringkas
    docker exec manabi-backend-prod python -m scripts.link_shared_passages --details    # + daftar kelompok/ambigu
    docker exec manabi-backend-prod python -m scripts.link_shared_passages --apply      # simpan
    docker exec manabi-backend-prod python -m scripts.link_shared_passages --rollback --apply   # lepas tautan backfill

Tidak menghapus data: questions.passage_ja lama tetap ada sebagai snapshot. Teks soal tidak dicetak (hanya kode soal).
"""
import argparse
import json
import sys
import uuid

from app.db.session import SessionLocal
from app.services import reading_passages


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="simpan perubahan (tanpa ini: dry-run)")
    ap.add_argument("--rollback", action="store_true", help="lepas tautan hasil backfill sebelumnya")
    ap.add_argument("--owner", type=uuid.UUID, default=None, help="batasi ke satu akun pemilik")
    ap.add_argument("--no-rescreen", action="store_true", help="lewati screening ulang job import")
    ap.add_argument("--details", action="store_true", help="cetak daftar kelompok dan kasus ambigu")
    a = ap.parse_args()
    with SessionLocal() as db:
        if a.rollback:
            rep = reading_passages.rollback_backfill(db, a.owner)
        else:
            rep = reading_passages.backfill(db, owner_id=a.owner, rescreen_jobs=not a.no_rescreen)
            if not a.details:
                rep = {**rep, "ambiguous": len(rep["ambiguous"]), "group_details": len(rep["group_details"])}
        if a.apply:
            db.commit()
        else:
            db.rollback()
    print(json.dumps({"mode": "apply" if a.apply else "dry-run", **rep}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
