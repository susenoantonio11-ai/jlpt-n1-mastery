"""Pola push + callback untuk worker transkripsi di VPS (lihat ai-worker/MANABI_INTEGRATION_AUDIT.md).

MANABI (Vercel) mengirim job ke worker (`POST {AI_WORKER_URL}/v1/jobs`). Worker yang menganggur tidak
menyentuh Neon sama sekali, sehingga compute Neon Free bisa tidur. Worker mengambil file lewat MANABI
(`/api/worker-media`, URL Blob bertanda tangan dibuat saat diunduh) dan mengirim progress serta hasil ke
endpoint `/internal/transcriptions/*`. Worker tidak memegang DATABASE_URL maupun token Blob.

Bila AI_WORKER_URL tidak diisi, semua fungsi di sini tidak melakukan apa pun dan job tetap bisa diambil
worker mode database (`python -m app.worker`) untuk development.
"""
import logging
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import TranscriptionJob
from app.models.enums import TranscriptionStatus
from app.worker.jobs import RUNNING

log = logging.getLogger("manabi.transcription.dispatch")


def _now() -> datetime:
    return datetime.now(UTC)


def payload_of(j: TranscriptionJob) -> dict:
    """Isi job untuk worker. Tidak memuat URL, nama file, atau data user."""
    # run = kunci deduplikasi di worker. Berubah setiap job diantrekan ulang (available_at baru), tetap
    # sama bila job yang sama hanya dikirim ulang karena balasan worker hilang.
    return {"job_id": str(j.id), "attempt": j.attempts + 1, "run": f"{j.attempts + 1}.{int(j.available_at.timestamp() * 1_000_000)}",
            "language": j.language, "model": j.model_name, "enable_topics": j.enable_topics}


def dispatchable(j: TranscriptionJob) -> bool:
    return (j.status == TranscriptionStatus.QUEUED and not j.cancel_requested and j.attempts < j.max_attempts
            and j.available_at <= _now())


def dispatch(db: Session, j: TranscriptionJob) -> bool:
    """Kirim satu job ke worker. Tidak pernah melempar error ke user: kegagalan dicoba lagi nanti.

    `dispatched_at` dicatat SEBELUM request dikirim, karena worker bisa langsung melapor mulai sebelum
    balasan HTTP diterima di sini. Bila pengiriman gagal, tanda itu dihapus lagi (hanya bila job masih antre).
    """
    s = get_settings()
    if not s.remote_worker_enabled or not dispatchable(j):
        return False
    payload = payload_of(j)
    j.dispatched_at = j.last_dispatch_at = _now()
    j.dispatch_attempts = (j.dispatch_attempts or 0) + 1
    j.stage_message = "Mengirim job ke worker"
    db.commit()
    ok = False
    try:
        r = httpx.post(f"{s.ai_worker_url.rstrip('/')}/v1/jobs", json=payload,
                       headers={"Authorization": f"Bearer {s.ai_worker_token.get_secret_value()}"},
                       timeout=s.ai_worker_dispatch_timeout)
        ok = r.status_code in (200, 202)
        if not ok:
            log.warning("Worker menolak job %s: HTTP %s", j.id, r.status_code)
    except httpx.HTTPError as e:
        log.warning("Worker tidak bisa dihubungi untuk job %s: %s", j.id, type(e).__name__)
    still_queued = (TranscriptionJob.id == j.id, TranscriptionJob.status == TranscriptionStatus.QUEUED,
                    TranscriptionJob.attempts == payload["attempt"] - 1)
    if ok:
        db.execute(update(TranscriptionJob).where(*still_queued, TranscriptionJob.stage_message == "Mengirim job ke worker")
                   .values(stage_message="Diterima worker, menunggu giliran"))
    else:
        db.execute(update(TranscriptionJob).where(*still_queued).values(
            dispatched_at=None, stage_message="Worker belum bisa dihubungi, dicoba lagi otomatis"))
    db.commit()
    db.refresh(j)
    return ok


def recover_job(db: Session, j: TranscriptionJob, commit: bool = True) -> None:
    """Job berjalan tanpa progress terlalu lama: worker dianggap mati, antrekan ulang atau gagalkan."""
    s = get_settings()
    if j.status not in RUNNING or j.heartbeat_at is None:
        return
    if j.heartbeat_at > _now() - timedelta(seconds=s.ai_worker_stale_seconds):
        return
    if j.cancel_requested:
        j.status, j.completed_at, j.stage_message = TranscriptionStatus.CANCELLED, _now(), "Dibatalkan"
    elif j.attempts < j.max_attempts:
        j.status, j.progress, j.available_at, j.dispatched_at = TranscriptionStatus.QUEUED, 0, _now(), None
        j.stage_message = "Worker berhenti di tengah proses, job diantrekan ulang"
    else:
        j.status, j.completed_at, j.stage_message = TranscriptionStatus.FAILED, _now(), "Gagal"
        j.error_message = "Worker berhenti berulang kali saat memproses job ini"
    if commit:
        db.commit()


def ensure_progress(db: Session, j: TranscriptionJob) -> None:
    """Dipanggil saat UI menanyakan status: pulihkan job macet dan kirim ulang job yang belum diterima worker.

    Dibatasi sekali per AI_WORKER_REDISPATCH_SECONDS per job agar polling UI tidak membanjiri worker.
    """
    s = get_settings()
    if not s.remote_worker_enabled:
        return
    recover_job(db, j)
    if j.dispatched_at is not None or not dispatchable(j):
        return
    if j.last_dispatch_at and j.last_dispatch_at > _now() - timedelta(seconds=s.ai_worker_redispatch_seconds):
        return
    dispatch(db, j)


def pending_for_worker(db: Session, worker_id: str, running: set[str], limit: int = 20) -> tuple[list[dict], int | None]:
    """Worker baru menyala atau selesai satu job: kembalikan job yang perlu dikerjakan.

    - Job yang tercatat sedang dikerjakan worker ini tetapi tidak ada di daftar `running` = yatim (worker
      restart), dikembalikan ke antrean.
    - Job macet milik worker lain dipulihkan dengan aturan heartbeat.
    - Hasil: daftar job siap kerja dan berapa detik lagi job berikutnya (backoff retry) siap.
    """
    jobs = db.scalars(select(TranscriptionJob).where(TranscriptionJob.status.in_(RUNNING))
                      .with_for_update(skip_locked=True)).all()
    for j in jobs:
        if j.worker_id == worker_id and str(j.id) not in running:
            j.heartbeat_at = datetime(2000, 1, 1, tzinfo=UTC)  # paksa dianggap macet
        recover_job(db, j, commit=False)
    db.flush()  # sesi memakai autoflush=False: perubahan di atas harus terlihat oleh query berikutnya
    queued = db.scalars(select(TranscriptionJob).where(
        TranscriptionJob.status == TranscriptionStatus.QUEUED, TranscriptionJob.cancel_requested.is_(False))
        .order_by(TranscriptionJob.available_at, TranscriptionJob.created_at)).all()
    ready, wait = [], None
    for j in queued:
        if j.attempts >= j.max_attempts:
            continue
        if j.available_at <= _now():
            if len(ready) < limit:
                ready.append(payload_of(j))
                j.dispatched_at = j.last_dispatch_at = _now()
                j.dispatch_attempts = (j.dispatch_attempts or 0) + 1
                j.stage_message = "Diterima worker, menunggu giliran"
        else:
            secs = int((j.available_at - _now()).total_seconds()) + 1
            wait = secs if wait is None else min(wait, secs)
    db.commit()
    return ready, wait
