"""Operasi database untuk antrean transkripsi (tanpa Redis): klaim, heartbeat, simpan hasil, gagal/batal.

Klaim memakai `FOR UPDATE SKIP LOCKED`, sehingga beberapa worker bisa berjalan bersamaan tanpa mengambil
job yang sama. Penyimpanan hasil berjalan dalam satu transaksi dan menghapus transkrip lama milik job yang
sama lebih dulu, sehingga job yang diulang (retry) tidak membuat data ganda (idempoten).
"""
import logging
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, text, update
from sqlalchemy.orm import Session

from app.models import MediaAsset, TopicSegment, Transcript, TranscriptionJob, TranscriptSegment, TranscriptTopic
from app.models.enums import TRANSCRIPTION_ACTIVE, TranscriptionStatus
from app.services import transcript_text as tt

log = logging.getLogger(__name__)

RUNNING = (TranscriptionStatus.EXTRACTING, TranscriptionStatus.TRANSCRIBING, TranscriptionStatus.SEGMENTING)


def now() -> datetime:
    return datetime.now(UTC)


def claim_next(db: Session, worker_id: str, models: list[str]) -> TranscriptionJob | None:
    row = db.execute(text("""
        UPDATE transcription_jobs SET status = 'extracting', progress = 1, worker_id = :w,
               attempts = attempts + 1, started_at = now(), heartbeat_at = now(), updated_at = now(),
               error_message = NULL, stage_message = 'Job diambil worker'
        WHERE id = (
            SELECT id FROM transcription_jobs
            WHERE status = 'queued' AND available_at <= clock_timestamp() AND NOT cancel_requested
              AND model_name = ANY(:models)
            ORDER BY available_at, created_at
            FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING id"""), {"w": worker_id, "models": models}).first()
    db.commit()
    return db.get(TranscriptionJob, row[0]) if row else None


def recover_stale(db: Session, stale_seconds: int) -> int:
    """Job yang worker-nya mati (heartbeat lama) dikembalikan ke antrean atau ditandai gagal."""
    cutoff = now() - timedelta(seconds=stale_seconds)
    jobs = db.scalars(select(TranscriptionJob).where(
        TranscriptionJob.status.in_(RUNNING), TranscriptionJob.heartbeat_at < cutoff).with_for_update(skip_locked=True)).all()
    for j in jobs:
        if j.cancel_requested:
            j.status, j.completed_at = TranscriptionStatus.CANCELLED, now()
        elif j.attempts < j.max_attempts:
            j.status, j.progress, j.available_at = TranscriptionStatus.QUEUED, 0, now()
            j.dispatched_at = None  # mode push: kirim ulang ke worker
            j.stage_message = "Worker berhenti di tengah proses, job diantrekan ulang"
        else:
            j.status, j.completed_at = TranscriptionStatus.FAILED, now()
            j.error_message = "Worker berhenti berulang kali saat memproses job ini"
    db.commit()
    return len(jobs)


def report(db: Session, job_id: uuid.UUID, status: str, pct: int, msg: str) -> None:
    db.execute(update(TranscriptionJob).where(
        TranscriptionJob.id == job_id, TranscriptionJob.status.in_(TRANSCRIPTION_ACTIVE)).values(
        status=status, progress=pct, stage_message=msg, heartbeat_at=now()))
    db.commit()


def cancel_requested(db: Session, job_id: uuid.UUID) -> bool:
    return bool(db.scalar(select(TranscriptionJob.cancel_requested).where(TranscriptionJob.id == job_id)))


def mark_cancelled(db: Session, job_id: uuid.UUID) -> None:
    db.execute(update(TranscriptionJob).where(TranscriptionJob.id == job_id).values(
        status=TranscriptionStatus.CANCELLED, completed_at=now(), stage_message="Dibatalkan"))
    db.commit()


def requeue(db: Session, job_id: uuid.UUID, message: str) -> None:
    """Kembalikan ke antrean tanpa menghitung percobaan (worker dimatikan dengan rapi)."""
    db.execute(update(TranscriptionJob).where(TranscriptionJob.id == job_id).values(
        status=TranscriptionStatus.QUEUED, progress=0, stage_message=message, available_at=now(),
        attempts=TranscriptionJob.attempts - 1, worker_id=None, dispatched_at=None))
    db.commit()


def mark_failed(db: Session, job_id: uuid.UUID, message: str, retryable: bool, metrics: dict) -> str:
    j = db.get(TranscriptionJob, job_id)
    if j is None:
        return "missing"
    j.metrics = {**(j.metrics or {}), **metrics}
    if retryable and j.attempts < j.max_attempts and not j.cancel_requested:
        delay = 60 * (2 ** (j.attempts - 1))  # 1, 2, 4 menit
        j.status, j.progress, j.dispatched_at = TranscriptionStatus.QUEUED, 0, None
        j.available_at = now() + timedelta(seconds=delay)
        j.error_message = message[:2000]
        j.stage_message = f"Gagal sementara, dicoba ulang otomatis dalam {delay // 60} menit"
    else:
        j.status, j.completed_at = TranscriptionStatus.FAILED, now()
        j.error_message = message[:2000]
        j.stage_message = "Gagal"
    db.commit()
    return j.status


def save_result(db: Session, job: TranscriptionJob, segments: list[dict], topics: list[dict],
                meta: dict, metrics: dict) -> Transcript:
    media = db.get(MediaAsset, job.media_id)
    if media is None:
        raise RuntimeError("Media sumber sudah dihapus")
    db.execute(delete(Transcript).where(Transcript.job_id == job.id))  # idempoten untuk retry
    langs = [s.get("language") for s in segments]
    weights = [max(0.1, s["end_time"] - s["start_time"]) for s in segments]
    lang = job.language if job.language in ("id", "ja") else tt.dominant_language(langs, weights)
    tr = Transcript(media_id=job.media_id, job_id=job.id, language=lang,
                    full_text="\n".join(s["text"] for s in segments) if segments else "",
                    processing_metadata=meta)
    db.add(tr)
    db.flush()
    rows = []
    for s in segments:
        row = TranscriptSegment(transcript_id=tr.id, sequence_number=s["sequence_number"],
                                start_time=s["start_time"], end_time=s["end_time"], text=s["text"],
                                confidence=s.get("confidence"), language=s.get("language"))
        rows.append(row)
    db.add_all(rows)
    db.flush()
    for t in topics:
        topic = TranscriptTopic(transcript_id=tr.id, sequence_number=t["sequence_number"], title=t["title"][:200],
                                summary=t["summary"], keywords=t["keywords"], start_time=t["start_time"],
                                end_time=t["end_time"], boundary_score=t.get("boundary_score"))
        db.add(topic)
        db.flush()
        db.add_all(TopicSegment(topic_id=topic.id, segment_id=rows[i].id, sequence_number=k)
                   for k, i in enumerate(t["segment_indices"]))
    job.status, job.progress, job.completed_at = TranscriptionStatus.COMPLETED, 100, now()
    job.detected_language = lang if lang in ("id", "ja", "mixed", "other") else "other"
    job.stage_message = "Selesai"
    job.error_message = None
    job.metrics = {**(job.metrics or {}), **metrics}
    if not media.duration_seconds and meta.get("duration"):
        media.duration_seconds = meta["duration"]
    db.commit()
    _choukai_followup(db, job.media_id)
    return tr


def _choukai_followup(db: Session, media_id) -> None:
    """Materi Choukai yang menunggu transkrip ini langsung dideteksi dan (bila lengkap) masuk Question Bank.
    Kegagalan di sini tidak boleh membatalkan transkrip yang sudah tersimpan."""
    from app.services import choukai_service
    try:
        choukai_service.on_transcript_ready(db, media_id)
        db.commit()
    except Exception:  # noqa: BLE001
        db.rollback()
        log.exception("Deteksi Choukai otomatis gagal untuk media %s", media_id)
