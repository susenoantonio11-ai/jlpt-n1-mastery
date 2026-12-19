"""Sinkronkan Media Library dengan Question Bank (backfill transfer media_library). Default DRY-RUN.

    docker exec manabi-backend-prod python -m scripts.sync_media_library                              # dry-run
    docker exec manabi-backend-prod python -m scripts.sync_media_library --apply --export /tmp/ml.json
    docker exec manabi-backend-prod python -m scripts.sync_media_library --rollback /tmp/ml.json --apply

--apply: setiap record Question Bank yang punya soal (file maupun koleksi, dengan atau tanpa level) mendapat
transfer media_library berstatus transferred dengan snapshot jumlah soal per kategori. Idempotent: menjalankan ulang
tanpa perubahan sumber tidak menulis apa pun. Record yang di-withdraw admin dilewati.
--export menulis status media_library SEBELUM perubahan (tanpa teks soal) agar bisa dikembalikan.
--rollback FILE mengembalikan baris media_library ke isi FILE dan menghapus event auto_sync yang dibuat sesudahnya.
Catatan: selama kode auto-sync aktif, Media Library akan tersinkron lagi saat dibuka. Rollback penuh = revert PR
lalu jalankan --rollback.
"""
import argparse
import json
import sys
import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, select

from app.db.session import SessionLocal
from app.models.question_bank import QuestionBankTransfer, QuestionBankTransferEvent
from app.services import question_bank_service as qb


def _export(db) -> dict:
    rows = []
    for t in db.scalars(select(QuestionBankTransfer).where(QuestionBankTransfer.destination == "media_library")):
        rows.append({"id": str(t.id), "record_id": str(t.record_id), "status": t.status,
                     "source_version": t.source_version, "snapshot": t.snapshot, "attempts": t.attempts,
                     "last_error": t.last_error,
                     "transferred_by": str(t.transferred_by) if t.transferred_by else None,
                     "transferred_at": t.transferred_at.isoformat() if t.transferred_at else None})
    return {"exported_at": datetime.now(UTC).isoformat(), "media_library_transfers": rows}


def _rollback(db, path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    since = datetime.fromisoformat(data["exported_at"])
    keep = {uuid.UUID(r["id"]): r for r in data["media_library_transfers"]}
    out = {"restored": 0, "removed": 0, "events_removed": 0}
    out["events_removed"] = db.execute(delete(QuestionBankTransferEvent).where(
        QuestionBankTransferEvent.destination == "media_library", QuestionBankTransferEvent.action == qb.AUTO_SYNC,
        QuestionBankTransferEvent.created_at >= since)).rowcount
    for t in db.scalars(select(QuestionBankTransfer).where(QuestionBankTransfer.destination == "media_library")):
        r = keep.get(t.id)
        if r is None:
            db.execute(delete(QuestionBankTransferEvent).where(QuestionBankTransferEvent.transfer_id == t.id))
            db.delete(t)
            out["removed"] += 1
            continue
        t.status, t.source_version, t.snapshot = r["status"], r["source_version"], r["snapshot"]
        t.attempts, t.last_error = r["attempts"], r["last_error"]
        t.transferred_by = uuid.UUID(r["transferred_by"]) if r["transferred_by"] else None
        t.transferred_at = datetime.fromisoformat(r["transferred_at"]) if r["transferred_at"] else None
        out["restored"] += 1
    db.flush()
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="simpan perubahan (tanpa ini: dry-run)")
    ap.add_argument("--export", metavar="FILE", help="tulis status media_library sebelum perubahan (JSON)")
    ap.add_argument("--rollback", metavar="FILE", help="kembalikan status media_library dari FILE ekspor")
    a = ap.parse_args()
    with SessionLocal() as db:
        if a.rollback:
            rep = _rollback(db, a.rollback)
        else:
            if a.export:
                with open(a.export, "w", encoding="utf-8") as f:
                    json.dump(_export(db), f, ensure_ascii=False, indent=1, default=str)
            rep = qb.sync_media_library(db, dry_run=not a.apply)
            from app.services import learning_catalog_service as catalog
            m = catalog.media_analytics(db) if a.apply else None
            if m is not None:
                rep["media_library_after"] = {"resources": m.total_resources, "questions": m.total_questions,
                                              "unleveled_questions": m.unleveled_questions,
                                              "by_level": {b.level: b.questions for b in m.by_level}}
        if a.apply:
            db.commit()
        else:
            db.rollback()
    print(json.dumps({"mode": "apply" if a.apply else "dry-run", **rep}, ensure_ascii=False, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
