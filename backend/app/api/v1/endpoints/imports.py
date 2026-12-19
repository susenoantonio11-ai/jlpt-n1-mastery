import uuid
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, File, Form, HTTPException, Response, UploadFile, status

from app.api.deps import AdminUser, CurrentUser, DbSession
from app.core.config import get_settings
from app.schemas.imports import (
    AcknowledgePagesIn, ApproveIn, ApproveOut, BlobRegisterIn, CandidateData, CandidateList, CandidateOut, DocumentMoveIn, DocumentOut,
    ImportConfig, ImportSummary, JobOut, PassageLinkIn, PassageMergeIn, PassagePatch, PassageSplitIn,
    RejectIn, ReprocessIn, StartJobIn,
)
from app.services import import_service as svc
from app.services import import_screening, ocr_dispatch, reading_passages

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
    job = svc.start_job(db, user, doc_id, use_ai=body.use_ai, ai_consent=body.ai_consent, vision=body.vision,
                        extraction_mode=body.extraction_mode)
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


# ------------------------------------------------------------------ screening JLPT (pass 2, manifest, 聴解)

@router.post("/jobs/{job_id}/rescreen", response_model=JobOut)
def rescreen(job_id: uuid.UUID, user: AdminUser, db: DbSession):
    """Jalankan ulang pass 2 screening (section, bacaan, 聴解, flags) tanpa OCR ulang. Idempotent."""
    job, doc = svc.own_job(db, user, job_id)
    if job.status in svc.ACTIVE:
        raise HTTPException(409, detail={"code": "job_running", "message": "Proses masih berjalan"})
    import_screening.run(db, job, doc)
    db.commit()
    return svc.job_out(db, job, doc)


@router.post("/jobs/{job_id}/reprocess", response_model=JobOut)
def reprocess(job_id: uuid.UUID, body: ReprocessIn, background: BackgroundTasks, user: AdminUser, db: DbSession):
    """Baca ulang halaman gagal atau semua halaman scan (OCR lokal di AI Worker VPS) dalam job yang sama."""
    job, doc = svc.own_job(db, user, job_id)
    import_screening.reprocess(db, user, job, doc, body.scope, body.pages)
    db.commit()
    if ocr_dispatch.needs_worker(job):
        ocr_dispatch.dispatch(db, job)
    background.add_task(svc.run_in_background, job.id, user.id)
    job, doc = svc.own_job(db, user, job_id)
    return svc.job_out(db, job, doc)


@router.post("/jobs/{job_id}/acknowledge-pages", response_model=JobOut)
def acknowledge_pages(job_id: uuid.UUID, body: AcknowledgePagesIn, user: AdminUser, db: DbSession):
    job, doc = svc.own_job(db, user, job_id)
    import_screening.acknowledge_pages(db, user, job, doc, body.pages, body.note)
    db.commit()
    return svc.job_out(db, job, doc)


@router.get("/jobs/{job_id}/pages/{page}/ocr")
def page_ocr(job_id: uuid.UUID, page: int, user: AdminUser, db: DbSession):
    """Review hasil ekstraksi satu halaman: baris + bbox, konflik antar engine OCR, garis bawah, preprocessing."""
    job, doc = svc.own_job(db, user, job_id)
    try:
        _, data = svc.document_file(db, user, doc.id)
    except HTTPException:
        data = None
    return import_screening.page_ocr_review(job, doc, page, data)


@router.get("/jobs/{job_id}/pages/{page}/image")
def page_image(job_id: uuid.UUID, page: int, user: AdminUser, db: DbSession):
    """Gambar halaman asli untuk dibandingkan dengan teks OCR (overlay bbox di Content Studio)."""
    job, doc = svc.own_job(db, user, job_id)
    _, data = svc.document_file(db, user, doc.id)
    png = import_screening.page_image(doc, page, data)
    return Response(content=png, media_type="image/png", headers={"cache-control": "private, max-age=300"})


@router.get("/jobs/{job_id}/audio")
def job_audio(job_id: uuid.UUID, user: AdminUser, db: DbSession):
    """Audio/video paket materi (聴解) dengan URL putar bertanda tangan dan transcript segments ber-timestamp."""
    job, doc = svc.own_job(db, user, job_id)
    return {"items": import_screening.package_audio(db, user, job, doc)}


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


# ------------------------------------------------------------------ bacaan bersama 読解 (Shared Passage), admin saja

@router.get("/jobs/{job_id}/passages")
def list_passages(job_id: uuid.UUID, user: AdminUser, db: DbSession, page: int = 1, size: int = 50):
    """Satu baris per bacaan (bukan per soal): urutan, halaman, level, jumlah soal tertaut, status review."""
    return reading_passages.list_grouped(db, user, job_id, max(1, page), min(max(1, size), 200))


@router.get("/passages/{pid}")
def get_passage(pid: uuid.UUID, user: AdminUser, db: DbSession):
    """Bacaan sekali + soal-soal tertaut berurutan (question_order 1..N)."""
    return reading_passages.get_passage(db, user, pid)


@router.patch("/passages/{pid}")
def update_passage(pid: uuid.UUID, body: PassagePatch, user: AdminUser, db: DbSession):
    """Edit bacaan sekali: berlaku ke semua soal yang tertaut. Tandai reviewed setelah tautan valid."""
    reading_passages.update_passage(db, user, pid, text=body.text, title=body.title, review_status=body.review_status,
                                    clear_flags=body.clear_flags)
    db.commit()
    return reading_passages.get_passage(db, user, pid)


@router.post("/passages/{pid}/link")
def link_passage(pid: uuid.UUID, body: PassageLinkIn, user: AdminUser, db: DbSession):
    reading_passages.link(db, user, pid, body.candidate_ids)
    db.commit()
    return reading_passages.get_passage(db, user, pid)


@router.post("/passages/{pid}/unlink")
def unlink_passage(pid: uuid.UUID, body: PassageLinkIn, user: AdminUser, db: DbSession):
    reading_passages.unlink(db, user, pid, body.candidate_ids)
    db.commit()
    return reading_passages.get_passage(db, user, pid)


@router.post("/passages/{pid}/reorder")
def reorder_passage(pid: uuid.UUID, body: PassageLinkIn, user: AdminUser, db: DbSession):
    reading_passages.reorder(db, user, pid, body.candidate_ids)
    db.commit()
    return reading_passages.get_passage(db, user, pid)


@router.post("/passages/{pid}/split")
def split_passage(pid: uuid.UUID, body: PassageSplitIn, user: AdminUser, db: DbSession):
    new = reading_passages.split(db, user, pid, body.candidate_ids, body.split_at, body.confirm)
    db.commit()
    return reading_passages.get_passage(db, user, new.id)


@router.post("/passages/merge")
def merge_passages(body: PassageMergeIn, user: AdminUser, db: DbSession):
    target = reading_passages.merge(db, user, body.passage_ids, body.confirm)
    db.commit()
    return reading_passages.get_passage(db, user, target.id)
