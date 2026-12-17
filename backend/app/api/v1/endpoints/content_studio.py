"""Content Studio (Resources Studio): ADMIN ONLY. Semua endpoint memakai AdminUser (403 untuk user biasa)."""
import uuid
from typing import Literal

from fastapi import APIRouter, Query, Response, status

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
from app.services import content_studio_service as svc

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
def get_item(item_id: uuid.UUID, admin: AdminUser, db: DbSession):
    return svc.detail(db, admin, item_id)


@router.patch("/items/{item_id}", response_model=StudioDetail)
def patch_item(item_id: uuid.UUID, body: StudioPatch, admin: AdminUser, db: DbSession):
    svc.patch(db, admin, item_id, body)
    db.commit()
    return svc.detail(db, admin, item_id)


@router.post("/items/{item_id}/publish", response_model=StudioDetail)
def publish(item_id: uuid.UUID, admin: AdminUser, db: DbSession):
    svc.publish(db, admin, item_id)
    db.commit()
    return svc.detail(db, admin, item_id)


@router.post("/items/{item_id}/retry", response_model=StudioDetail)
def retry(item_id: uuid.UUID, admin: AdminUser, db: DbSession):
    svc.retry(db, admin, item_id)
    db.commit()
    return svc.detail(db, admin, item_id)


@router.post("/items/{item_id}/process", response_model=ProcessOut)
def process(item_id: uuid.UUID, body: ProcessIn, admin: AdminUser, db: DbSession):
    """Mulai proses semua file paket (ekstraksi dokumen + transkripsi audio/video). Idempotent, tidak menerbitkan."""
    from app.models import TranscriptionJob
    from app.services import transcription_dispatch as dsp
    out = svc.process(db, admin, item_id, body)
    db.commit()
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
@router.post("/items/{item_id}/{action}", response_model=StudioDetail)
def change_status(item_id: uuid.UUID, action: Literal["unpublish", "archive", "restore"], admin: AdminUser,
                  db: DbSession):
    svc.set_status(db, admin, item_id, action)
    db.commit()
    return svc.detail(db, admin, item_id)
