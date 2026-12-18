"""Content Studio (Resources Studio): ADMIN ONLY. Semua endpoint memakai AdminUser (403 untuk user biasa)."""
import uuid
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Query, Response, status
from sqlalchemy import select

from app.api.deps import AdminUser, DbSession
from app.schemas.content_studio import (
    AttachIn,
    FileOption,
    ProcessIn,
    ProcessOut,
    StudioDetail,
    StudioList,
    StudioPatch,
)
from app.schemas.choukai import StudioChoukaiCreate
from app.schemas.question_bank import SaveOut
from app.services import content_studio_service as svc
from app.services import question_bank_service as qb

router = APIRouter(prefix="/content-studio", tags=["content-studio"])

StageQ = Literal["uploaded", "processing", "failed", "needs_review", "ready_to_publish", "published", "unpublished",
                 "archived"]


@router.get("/items", response_model=StudioList)
def list_items(admin: AdminUser, db: DbSession, stage: StageQ | None = None,
               file_type: Literal["pdf", "document", "image", "audio", "video", "package"] | None = None,
               category: str | None = Query(default=None, max_length=32),
               level: str | None = Query(default=None, pattern=r"^([1-5]|unassigned)$"),
               q: str | None = Query(default=None, max_length=120)):
    out = svc.list_items(db, admin, stage=stage, file_type=file_type, category=category, level=level, q=q)
    db.commit()  # registrasi materi untuk file baru (idempotent)
    return out


@router.get("/items/{item_id}", response_model=StudioDetail)
def get_item(item_id: uuid.UUID, admin: AdminUser, db: DbSession, background: BackgroundTasks):
    out = svc.detail(db, admin, item_id)
    if _kick_jobs(db, out, background, admin.id):
        out = svc.detail(db, admin, item_id)
    return out


def _kick_jobs(db, detail: StudioDetail, background: BackgroundTasks, owner_id: uuid.UUID) -> bool:
    """Pemulihan job ekstraksi tanpa bergantung pada browser: kirim (ulang) OCR ke AI Worker bila belum terkirim
    atau worker diam terlalu lama, dan lanjutkan unit teks yang berhenti (mis. backend sempat restart)."""
    from datetime import UTC, datetime

    from app.models import ExtractionJob
    from app.services import import_service, ocr_dispatch
    kicked = False
    for j in detail.jobs:
        if j.kind != "extraction":
            continue
        job = db.get(ExtractionJob, j.id)
        if job is None or job.status not in import_service.ACTIVE:
            continue
        if ocr_dispatch.needs_worker(job):
            ocr_dispatch.ensure(db, job)
            kicked = True
        lease = (job.meta or {}).get("lease_until")
        idle = (datetime.now(UTC) - job.updated_at).total_seconds() if job.updated_at else 0
        local_left = import_service.has_runnable(job)
        if local_left and idle > 60 and (not lease or datetime.fromisoformat(lease) < datetime.now(UTC)):
            background.add_task(import_service.run_in_background, job.id, owner_id)
    return kicked


@router.patch("/items/{item_id}", response_model=StudioDetail)
def patch_item(item_id: uuid.UUID, body: StudioPatch, admin: AdminUser, db: DbSession):
    svc.patch(db, admin, item_id, body)
    db.commit()
    return svc.detail(db, admin, item_id)


@router.post("/items/{item_id}/save", response_model=SaveOut)
def save_to_question_bank(item_id: uuid.UUID, admin: AdminUser, db: DbSession):
    """Save hasil review -> record kanonik Question Bank (idempotent). Tidak menerbitkan apa pun: transfer ke
    Learning Materials dan Media Library dilakukan terpisah dari Question Bank."""
    out = qb.save_from_studio(db, admin, item_id)
    db.commit()
    return out


@router.post("/items/{item_id}/publish", response_model=StudioDetail)
def publish(item_id: uuid.UUID, admin: AdminUser, db: DbSession):
    """Kompatibilitas: publish lama = Save ke Question Bank + transfer ke Learning Material."""
    m = svc.publish(db, admin, item_id)
    qb.on_material_published(db, admin, m)
    db.commit()
    return svc.detail(db, admin, item_id)


@router.post("/items/{item_id}/retry", response_model=StudioDetail)
def retry(item_id: uuid.UUID, admin: AdminUser, db: DbSession):
    svc.retry(db, admin, item_id)
    db.commit()
    return svc.detail(db, admin, item_id)


@router.post("/items/{item_id}/process", response_model=ProcessOut)
def process(item_id: uuid.UUID, body: ProcessIn, background: BackgroundTasks, admin: AdminUser, db: DbSession):
    """Mulai proses semua file paket (ekstraksi dokumen + transkripsi audio/video). Idempotent, tidak menerbitkan.
    Ekstraksi dokumen (termasuk OCR lokal halaman scan) berjalan di latar belakang, bukan di dalam request ini."""
    from app.models import ExtractionJob, TranscriptionJob
    from app.services import import_service, ocr_dispatch
    from app.services import transcription_dispatch as dsp
    out = svc.process(db, admin, item_id, body)
    db.commit()
    for s in out.started:
        if s.kind == "extraction" and s.status in ("started", "running") and s.job_id:
            # Halaman scan -> antrean AI Worker VPS. Halaman teks diproses backend di latar belakang.
            job = db.get(ExtractionJob, s.job_id)
            if job is not None:
                ocr_dispatch.ensure(db, job)
            background.add_task(import_service.run_in_background, s.job_id, admin.id)
    for s in out.started:
        if s.kind == "transcription" and s.status == "started" and s.job_id:
            j = db.get(TranscriptionJob, s.job_id)
            if j is not None:
                dsp.ensure_progress(db, j)  # kirim ke worker VPS (no-op tanpa AI_WORKER_URL)
    return out


@router.get("/items/{item_id}/file-options", response_model=list[FileOption])
def file_options(item_id: uuid.UUID, admin: AdminUser, db: DbSession, q: str | None = Query(default=None, max_length=80)):
    return svc.file_options(db, admin, item_id, q)


@router.post("/items/{item_id}/files", response_model=StudioDetail)
def attach(item_id: uuid.UUID, body: AttachIn, admin: AdminUser, db: DbSession):
    svc.attach(db, admin, item_id, body)
    db.commit()
    return svc.detail(db, admin, item_id)


@router.delete("/items/{item_id}/files/{link_id}", response_model=StudioDetail)
def detach(item_id: uuid.UUID, link_id: uuid.UUID, admin: AdminUser, db: DbSession):
    svc.detach(db, admin, item_id, link_id)
    db.commit()
    return svc.detail(db, admin, item_id)


@router.get("/by-file/{source}/{file_id}", response_model=StudioDetail)
def by_file(source: Literal["document", "media"], file_id: uuid.UUID, admin: AdminUser, db: DbSession,
            response: Response):
    """Wizard import: cari (atau daftarkan) materi untuk file yang baru diupload."""
    m = svc.find_for_file(db, admin, source, file_id)
    db.commit()
    response.status_code = status.HTTP_200_OK
    return svc.detail(db, admin, m.id)


# Didaftarkan terakhir agar tidak menangkap /retry dan /files.
@router.post("/items/{item_id}/choukai", response_model=StudioDetail)
def setup_choukai(item_id: uuid.UUID, body: StudioChoukaiCreate, admin: AdminUser, db: DbSession):
    """Siapkan struktur Choukai (Mondai + soal sebagai rentang waktu audio asli) untuk audio item ini. Memakai
    transkrip worker yang sudah ada; bila belum ada, transkripsi diantrekan ke AI Worker VPS. Idempotent."""
    from app.models import TranscriptionJob
    from app.models.enums import TranscriptionStatus
    from app.services import choukai_service
    from app.services import transcription_dispatch as dsp
    m = svc.own_material(db, admin, item_id)
    exam = choukai_service.create_for_material(db, admin, m, body.template_id, body.title)
    db.commit()
    j = db.scalar(select(TranscriptionJob).where(TranscriptionJob.media_id == exam.media_id,
                                                 TranscriptionJob.status == TranscriptionStatus.QUEUED)
                  .order_by(TranscriptionJob.created_at.desc()).limit(1))
    if j is not None:
        dsp.ensure_progress(db, j)  # kirim ke worker VPS (no-op tanpa AI_WORKER_URL)
    return svc.detail(db, admin, item_id)


@router.post("/items/{item_id}/{action}", response_model=StudioDetail)
def change_status(item_id: uuid.UUID, action: Literal["unpublish", "archive", "restore"], admin: AdminUser,
                  db: DbSession):
    m = svc.set_status(db, admin, item_id, action)
    if m.publish_status != "published":
        qb.on_material_hidden(db, admin, m)
    db.commit()
    return svc.detail(db, admin, item_id)
