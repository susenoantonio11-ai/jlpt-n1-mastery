"""Migrasi question bank lama -> Question Bank (Resources Studio). Default DRY-RUN: semua perubahan dijalankan lalu
di-rollback, hanya laporan yang dicetak. Idempotent: soal yang sudah dikelola record dilewati.

    docker exec manabi-backend-prod python -m scripts.migrate_legacy_question_bank                 # dry-run
    docker exec manabi-backend-prod python -m scripts.migrate_legacy_question_bank --export /tmp/qb-export.json
    docker exec manabi-backend-prod python -m scripts.migrate_legacy_question_bank --apply --export /tmp/qb-export.json
    docker exec manabi-backend-prod python -m scripts.migrate_legacy_question_bank --rollback --apply

Yang dilakukan --apply: setiap soal (termasuk soft-deleted) mendapat record Question Bank:
- soal dari file yang masih ada -> record material (baris materi draft dibuat bila belum ada, tidak diterbitkan);
- soal tanpa file / file sumber sudah dihapus -> record koleksi (tautan question_bank_record_questions).
TIDAK mengubah atau menghapus soal, opsi, pembahasan, jawaban, sesi ujian, bookmark, kartu, atau catatan.
--export menulis ekspor sebelum perubahan (id + metadata soal, tanpa teks soal) dan manifest id yang dibuat.
Rollback menghapus hanya tautan/record/materi draft yang dibuat migrasi ini (provenance legacy_question_bank).
"""
import argparse
import json
import sys
from datetime import UTC, datetime

from sqlalchemy import select

from app.db.session import SessionLocal
from app.models import Question
from app.services import question_bank_service as qb


def _export(db) -> dict:
    rows = []
    for q in db.scalars(select(Question).order_by(Question.created_at)):
        rows.append({
            "id": str(q.id), "code": q.code, "owner_id": str(q.owner_id) if q.owner_id else None,
            "source_type": str(q.source_type.value), "category": str(q.category.value),
            "source_document_id": str(q.source_document_id) if q.source_document_id else None,
            "audio_asset_id": str(q.audio_asset_id) if q.audio_asset_id else None,
            "choukai_question_id": str(q.choukai_question_id) if q.choukai_question_id else None,
            "folder_id": str(q.folder_id) if q.folder_id else None,
            "verification_status": str(q.verification_status.value),
            "deleted": q.deleted_at is not None,
        })
    return {"exported_at": datetime.now(UTC).isoformat(), "questions": rows}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="simpan perubahan (tanpa ini: dry-run)")
    ap.add_argument("--rollback", action="store_true", help="batalkan hasil migrasi sebelumnya")
    ap.add_argument("--export", metavar="FILE", help="tulis ekspor sebelum perubahan + manifest hasil (JSON)")
    ap.add_argument("--details", action="store_true", help="cetak rincian per record")
    a = ap.parse_args()
    with SessionLocal() as db:
        if a.rollback:
            rep = qb.rollback_legacy(db)
        else:
            snapshot = _export(db) if a.export else None
            rep = qb.migrate_legacy(db)
            if snapshot is not None:
                with open(a.export, "w", encoding="utf-8") as f:
                    json.dump({**snapshot, "mode": "apply" if a.apply else "dry-run", "manifest": rep["created"]},
                              f, ensure_ascii=False, indent=1)
            created = rep.pop("created")
            rep["created_counts"] = {k: len(v) for k, v in created.items()}
            if not a.details:
                rep["by_record"] = sorted(((v["kind"], v["questions"]) for v in rep["by_record"].values()),
                                          key=lambda x: -x[1])
        if a.apply:
            db.commit()
        else:
            db.rollback()
    print(json.dumps({"mode": "apply" if a.apply else "dry-run", **rep}, ensure_ascii=False, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
