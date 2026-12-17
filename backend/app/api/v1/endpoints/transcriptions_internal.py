"""Endpoint internal untuk worker transkripsi VPS (pola push + callback).

Tidak memakai cookie user. Setiap request wajib membawa `Authorization: Bearer <AI_WORKER_CALLBACK_TOKEN>`
(dibandingkan waktu-konstan). Request lewat domain MANABI, sehingga proxy Next.js tetap menambahkan
X-Proxy-Secret. Bila AI_WORKER_CALLBACK_TOKEN kosong, semua endpoint menjawab 404.

Setiap callback membawa nomor `attempt`. Callback dari percobaan lama (mis. task yang terkirim dua kali)
ditolak 409 sehingga hasil ganda atau tertukar tidak mungkin tersimpan.
"""
import hmac
import logging
import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from fastapi.responses import FileResponse
from sqlalchemy import select

from app.api.deps import DbSession
from app.core.config import get_settings
from app.models import MediaAsset, Transcript, TranscriptionJob
from app.models.enums import TranscriptionStatus
from app.schemas.transcription_worker import (
    ERROR_MESSAGES,
    MediaLocation,
    PendingReply,
    ProgressReply,
    WorkerFailure,
    WorkerPending,
    WorkerProgress,
    WorkerResult,
)
from app.services import transcription_dispatch as dsp
from app.services.storage import get_storage
from app.worker import jobs as wj

log = logging.getLogger("manabi.transcription.internal")


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def require_worker(authorization: Annotated[str | None, Header()] = None) -> None:
    token = get_settings().ai_worker_callback_token
    expected = token.get_secret_value() if token else ""
    if not expected:
        raise _err(404, "not_found", "Tidak ditemukan")
    given = (authorization or "").removeprefix("Bearer ").strip()
    if not given or not hmac.compare_digest(given.encode(), expected.encode()):
        raise _err(401, "unauthorized", "Token worker tidak valid")


router = APIRouter(prefix="/internal/transcriptions", tags=["internal"], dependencies=[Depends(require_worker)],
                   include_in_schema=False)


def _now() -> datetime:
    return datetime.now(UTC)


def _job(db, job_id: uuid.UUID, lock: bool = False) -> TranscriptionJob:
    q = select(TranscriptionJob).where(TranscriptionJob.id == job_id)
    j = db.scalar(q.with_for_update() if lock else q)
    if j is None:
        raise _err(404, "job_not_found", "Job tidak ditemukan")
    return j


def _stale(j: TranscriptionJob, attempt: int) -> HTTPException | None:
    if attempt != j.attempts:
        return _err(409, "stale_attempt", "Percobaan ini sudah tidak berlaku")
    return None


@router.post("/pending", response_model=PendingReply)
def pending(body: WorkerPending, db: DbSession):
    """Worker menyala atau selesai satu job: minta daftar job yang perlu dikerjakan."""
    jobs, wait = dsp.pending_for_worker(db, body.worker_id, {str(x) for x in body.running})
    return PendingReply(jobs=jobs, retry_after_seconds=wait)


@router.get("/{job_id}/locate", response_model=MediaLocation)
def locate(job_id: uuid.UUID, db: DbSession):
    """Lokasi file sumber untuk route Next.js /api/worker-media. Backend s3: berisi URL GET bertanda tangan."""
    j = _job(db, job_id)
    if j.status not in (TranscriptionStatus.QUEUED, *wj.RUNNING):
        raise _err(409, "job_inactive", "Job tidak sedang diproses")
    m = db.get(MediaAsset, j.media_id)
    if m is None:
        raise _err(404, "media_not_found", "File media sumber sudah dihapus")
    from app.services.media_service import signed_url
    return MediaLocation(storage_backend=m.storage_backend, storage_key=m.storage_key, filename=m.filename,
                         mime_type=m.mime_type, size_bytes=m.size_bytes,
                         url=signed_url(m.storage_backend, m.storage_key, None, None))


@router.get("/{job_id}/file")
def local_file(job_id: uuid.UUID, db: DbSession):
    """Hanya untuk development (storage lokal). Di produksi file diambil langsung dari Blob."""
    loc = locate(job_id, db)
    if loc.storage_backend != "local":
        raise _err(404, "not_local", "File tidak disimpan lokal")
    path = get_storage("local").path_of(loc.storage_key)
    return FileResponse(path, media_type=loc.mime_type or "application/octet-stream")


@router.post("/{job_id}/progress", response_model=ProgressReply)
def progress(job_id: uuid.UUID, body: WorkerProgress, db: DbSession):
    """Laporan tahap. Laporan pertama sebuah percobaan sekaligus menandai job mulai dikerjakan.

    Balasan `cancel: true` meminta worker berhenti (user menekan Batal).
    """
    j = _job(db, job_id, lock=True)
    if j.status == TranscriptionStatus.QUEUED:
        if body.attempt != j.attempts + 1 or j.dispatched_at is None:
            raise _err(409, "stale_attempt", "Percobaan ini sudah tidak berlaku")
        if j.cancel_requested:
            return ProgressReply(cancel=True)
        j.attempts += 1
        j.started_at, j.worker_id, j.error_message = _now(), body.worker_id, None
    elif j.status in wj.RUNNING:
        if (e := _stale(j, body.attempt)) or j.worker_id != body.worker_id:
            raise e or _err(409, "stale_attempt", "Job dikerjakan worker lain")
    else:
        # selesai, gagal, atau dibatalkan saat worker masih berjalan
        return ProgressReply(cancel=True)
    j.status, j.progress, j.heartbeat_at = TranscriptionStatus(body.status), body.progress, _now()
    j.stage_message = body.message or j.stage_message
    db.commit()
    return ProgressReply(cancel=j.cancel_requested)


@router.post("/{job_id}/result")
def result(job_id: uuid.UUID, body: WorkerResult, db: DbSession, response: Response):
    """Hasil akhir. Disimpan dalam satu transaksi. Callback ganda untuk job yang sudah selesai = 200 tanpa
    menyimpan ulang (idempoten)."""
    j = _job(db, job_id, lock=True)
    if j.status == TranscriptionStatus.COMPLETED and db.scalar(select(Transcript.id).where(Transcript.job_id == j.id)):
        response.status_code = 200
        return {"status": "duplicate"}
    if j.status not in wj.RUNNING:
        raise _err(409, "stale_attempt", "Job tidak sedang diproses")
    if (e := _stale(j, body.attempt)) is not None:
        raise e
    if j.cancel_requested:
        wj.mark_cancelled(db, j.id)
        return {"status": "cancelled"}
    segs = [s.model_dump() for s in body.segments]
    topics = [t.model_dump() for t in body.topics] if j.enable_topics else []
    meta = {**body.meta, "worker_id": body.worker_id}
    try:
        wj.save_result(db, j, segs, topics, meta, body.metrics)
    except RuntimeError as e:  # media sumber dihapus saat diproses
        db.rollback()
        wj.mark_failed(db, j.id, str(e), retryable=False, metrics=body.metrics)
        return {"status": "failed"}
    log.info("Job %s selesai dari worker %s: %d segmen, %d topik", j.id, body.worker_id, len(segs), len(topics))
    return {"status": "completed"}


@router.post("/{job_id}/failed")
def failed(job_id: uuid.UUID, body: WorkerFailure, db: DbSession):
    j = _job(db, job_id, lock=True)
    if j.status not in wj.RUNNING:
        return {"status": j.status}
    if (e := _stale(j, body.attempt)) is not None:
        raise e
    if body.code == "CANCELLED" or j.cancel_requested:
        wj.mark_cancelled(db, j.id)
        return {"status": "cancelled"}
    if body.code == "WORKER_SHUTDOWN":
        wj.requeue(db, j.id, ERROR_MESSAGES["WORKER_SHUTDOWN"])
        return {"status": "queued"}
    st = wj.mark_failed(db, j.id, ERROR_MESSAGES.get(body.code, ERROR_MESSAGES["PROCESSING_FAILED"]),
                        retryable=body.retryable, metrics={**body.metrics, "error_code": body.code})
    return {"status": st}
