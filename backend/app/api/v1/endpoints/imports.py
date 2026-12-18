import uuid
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, Response, UploadFile, status

from app.api.deps import AdminUser, CurrentUser, DbSession
from app.core.config import get_settings
from app.schemas.imports import (
    ApproveIn, ApproveOut, BlobRegisterIn, CandidateData, CandidateList, CandidateOut, DocumentMoveIn, DocumentOut,
    ImportConfig, ImportSummary, JobOut,
    RejectIn, StartJobIn,
)
from app.services import import_service as svc
from app.services import ocr_dispatch

router = APIRouter(prefix="/imports", tags=["imports"])


@router.get("/config", response_model=ImportConfig)
def import_config(user: CurrentUser):
    return svc.config()


@router.get("/summary", response_model=ImportSummary)
def import_summary(user: CurrentUser, db: DbSession):
    """Statistik Document Import: dokumen, soal hasil ekstraksi, kosakata dan kanji yang dikoleksi dari dokumen."""
    return svc.summary(db, user)


@router.get("/documents", response_model=list[DocumentOut])
def list_documents(user: CurrentUser, db: DbSession, folder_id: uuid.UUID | None = None):
    return svc.list_documents(db, user, folder_id)


@router.post("/documents", response_model=DocumentOut, status_code=status.HTTP_201_CREATED)
async def upload_document(user: AdminUser, db: DbSession, file: UploadFile = File(...), filename: str | None = Form(default=None),
                          folder_id: uuid.UUID | None = Form(default=None)):
    limit = get_settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, detail={"code": "file_too_large", "message": f"Ukuran file maksimal {get_settings().max_upload_mb} MB"})
    doc, dup = svc.upload_direct(db, user, (filename or file.filename or "dokumen")[:255], data, folder_id)
    db.commit()
    return svc.document_out(db, user, doc, duplicate=dup)


@router.post("/documents/blob", response_model=DocumentOut, status_code=status.HTTP_201_CREATED)
def register_blob(body: BlobRegisterIn, user: AdminUser, db: DbSession):
    doc, dup = svc.register_blob(db, user, body.pathname, body.filename, body.folder_id)
    db.commit()
    return svc.document_out(db, user, doc, duplicate=dup)


@router.get("/candidates/{cid}/figure")
def candidate_figure(cid: uuid.UUID, user: CurrentUser, db: DbSession):
    png = svc.candidate_figure(db, user, cid)
    return Response(content=png, media_type="image/png", headers={"cache-control": "private, max-age=300"})


@router.patch("/documents/{doc_id}", response_model=DocumentOut)
def move_document(doc_id: uuid.UUID, body: DocumentMoveIn, user: AdminUser, db: DbSession):
    doc = svc.move_document(db, user, doc_id, body.folder_id, body.move_questions)
    db.commit()
    return svc.document_out(db, user, doc)


@router.get("/documents/{doc_id}", response_model=DocumentOut)
def get_document(doc_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.document_out(db, user, svc.own_document(db, user, doc_id))


@router.get("/documents/{doc_id}/file")
def document_file(doc_id: uuid.UUID, user: CurrentUser, db: DbSession, download: bool = False):
    doc, data = svc.document_file(db, user, doc_id)
    # inline hanya untuk tipe yang aman ditampilkan, sisanya diunduh. download=true memaksa unduh.
    inline = not download and doc.mime_type in ("application/pdf", "image/png", "image/jpeg", "text/plain")
    disp = "inline" if inline else "attachment"
    media = "text/plain; charset=utf-8" if doc.mime_type == "text/plain" else doc.mime_type
    headers = {
        "content-disposition": f"{disp}; filename*=UTF-8''{quote(doc.original_filename)}",
        "cache-control": "private, max-age=300",
    }
    if doc.mime_type != "application/pdf":  # CSP sandbox membuat penampil PDF browser menolak membuka file
        headers["content-security-policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"
    return Response(content=data, media_type=media, headers=headers)


@router.delete("/documents/{doc_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(doc_id: uuid.UUID, user: AdminUser, db: DbSession):
    svc.delete_document(db, user, doc_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/documents/{doc_id}/jobs", response_model=JobOut, status_code=status.HTTP_201_CREATED)
def start_job(doc_id: uuid.UUID, body: StartJobIn, user: AdminUser, db: DbSession):
    job = svc.start_job(db, user, doc_id, use_ai=body.use_ai, ai_consent=body.ai_consent, vision=body.vision)
    db.commit()
    ocr_dispatch.ensure(db, job)  # halaman scan: kirim ke AI Worker VPS (no-op tanpa AI_WORKER_URL)
    job, doc = svc.own_job(db, user, job.id)
    return svc.job_out(db, job, doc)


@router.get("/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: uuid.UUID, user: CurrentUser, db: DbSession):
    job, doc = svc.own_job(db, user, job_id)
    return svc.job_out(db, job, doc)


@router.post("/jobs/{job_id}/step", response_model=JobOut)
def step_job(job_id: uuid.UUID, user: AdminUser, db: DbSession):
    svc.step(db, user, job_id)
    job, doc = svc.own_job(db, user, job_id)
    ocr_dispatch.ensure(db, job)
    return svc.job_out(db, job, doc)


@router.post("/jobs/{job_id}/cancel", response_model=JobOut)
def cancel_job(job_id: uuid.UUID, user: AdminUser, db: DbSession):
    svc.cancel_job(db, user, job_id)
    db.commit()
    job, doc = svc.own_job(db, user, job_id)
    return svc.job_out(db, job, doc)


@router.get("/jobs/{job_id}/candidates", response_model=CandidateList)
def list_candidates(job_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return CandidateList(items=svc.list_candidates(db, user, job_id))


@router.patch("/candidates/{cid}", response_model=CandidateOut)
def edit_candidate(cid: uuid.UUID, body: CandidateData, user: AdminUser, db: DbSession):
    c = svc.edit_candidate(db, user, cid, body)
    db.commit()
    return svc.candidate_out(db, user, c)


@router.post("/candidates/approve", response_model=ApproveOut)
def approve(body: ApproveIn, user: AdminUser, db: DbSession):
    out = svc.approve(db, user, body.ids, body.tags)
    db.commit()
    return out


@router.post("/candidates/reject")
def reject(body: RejectIn, user: AdminUser, db: DbSession):
    n = svc.reject(db, user, body.ids)
    db.commit()
    return {"rejected": n}
