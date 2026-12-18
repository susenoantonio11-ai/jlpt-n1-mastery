"""Endpoint internal untuk OCR dokumen scan oleh AI Worker VPS (pola push + callback, sama seperti transkripsi).

Wajib `Authorization: Bearer <AI_WORKER_CALLBACK_TOKEN>` (dicek waktu-konstan, lihat require_worker). Setiap
callback membawa nomor `run`. Callback dari run lama ditolak 409 sehingga hasil ganda tidak tersimpan.
"""
import uuid

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.api.deps import DbSession
from app.api.v1.endpoints.transcriptions_internal import require_worker
from app.services import ocr_dispatch as od

router = APIRouter(prefix="/internal/documents", tags=["internal"], dependencies=[Depends(require_worker)],
                   include_in_schema=False)


class StartIn(BaseModel):
    run: int = Field(ge=1)
    worker_id: str = Field(default="worker", max_length=64)


class PageIn(StartIn):
    index: int = Field(ge=0)
    text: str = Field(default="", max_length=60000)
    confidence: float | None = Field(default=None, ge=0, le=1)
    engine: str | None = Field(default=None, max_length=64)
    error: str | None = Field(default=None, max_length=500)
    # Pipeline hybrid: provenance per halaman (baris + bbox, konflik cross-check, garis bawah). Opsional, worker
    # lama tetap kompatibel.
    detail: dict | None = None
    status: str | None = Field(default=None, pattern="^(extracted|needs_review|blank_or_noncontent|failed)$")


class FailedIn(StartIn):
    message: str = Field(max_length=500)
    fatal: bool = False


def _stale() -> HTTPException:
    return HTTPException(409, detail={"code": "stale_run", "message": "Run OCR ini sudah tidak berlaku"})


def _busy() -> HTTPException:
    return HTTPException(503, detail={"code": "busy", "message": "Job sedang diproses, coba lagi"})


@router.post("/{job_id}/start")
def start(job_id: uuid.UUID, body: StartIn, db: DbSession):
    try:
        out = od.start(db, job_id, body.run, body.worker_id)
    except od.Busy as e:
        raise _busy() from e
    if out is None:
        raise _stale()
    if out["url"] is None and out["storage_backend"] == "local":
        out["url"] = f"/api/v1/internal/documents/{job_id}/file"  # development: dilayani backend
    if out["url"] is None:
        raise HTTPException(503, detail={"code": "storage_unavailable", "message": "File sumber tidak bisa dibuka"})
    return out


@router.get("/{job_id}/file")
def local_file(job_id: uuid.UUID, db: DbSession):
    """Hanya development (storage lokal). Di produksi worker mengunduh dari object storage S3 VPS."""
    from app.services.import_service import _load_bytes
    job, doc = od._job(db, job_id)
    if doc.storage_backend != "local" or job.status not in od.ACTIVE:
        raise HTTPException(404, detail={"code": "not_found", "message": "Tidak ditemukan"})
    return Response(_load_bytes(doc), media_type=doc.mime_type)


@router.post("/{job_id}/page")
def page(job_id: uuid.UUID, body: PageIn, db: DbSession):
    try:
        cancel = od.page_result(db, job_id, body.run, body.index, body.text, body.confidence, body.engine, body.error,
                                body.detail, body.status)
    except od.Busy as e:
        raise _busy() from e
    if cancel is None:
        raise _stale()
    return {"ok": True, "cancel": cancel}


@router.post("/{job_id}/failed")
def failed(job_id: uuid.UUID, body: FailedIn, db: DbSession):
    try:
        ok = od.failed(db, job_id, body.run, body.message, body.fatal)
    except od.Busy as e:
        raise _busy() from e
    if not ok:
        raise _stale()
    return {"ok": True}
