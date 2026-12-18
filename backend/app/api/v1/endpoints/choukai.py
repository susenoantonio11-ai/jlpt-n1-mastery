"""Endpoint Choukai (聴解).

Dua sisi yang dipisah tegas:
- Admin (AdminUser): bagian dari pipeline Content Studio. Template, deteksi Mondai/soal dari transkrip worker,
  koreksi rentang klip, kunci, ekstraksi PDF. Hasilnya disimpan ke Question Bank lewat Save di Content Studio.
- Learner (CurrentUser, baca-saja): katalog Listening Studio dan workspace untuk paket yang SUDAH dipublish dari
  Question Bank (Transfer to Learning Material), Learning Mode, Exam Mode, dan sesi/jawaban milik user sendiri.
  Tidak ada endpoint learner yang memicu transkripsi, deteksi, review, publish, atau transfer.

Konvensi MANABI: prefix /api/v1, auth cookie JWT, error {code, message}.
"""
import uuid

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Response, status

from app.api.deps import AdminUser, CurrentUser, DbSession
from app.schemas.choukai import (
    AttemptOut,
    AttemptPatch,
    AttemptStart,
    AttemptSummary,
    ChoukaiDetectIn,
    ChoukaiExamCreate,
    ChoukaiExamOut,
    ChoukaiCatalogOut,
    ChoukaiExamSummary,
    ChoukaiWorkspaceOut,
    ChoukaiKeysIn,
    ChoukaiPublishIn,
    ChoukaiQuestionOut,
    ChoukaiQuestionPatch,
    ChoukaiTemplateIn,
    ChoukaiTemplateOut,
    ExamViewOut,
    LearningViewOut,
    PdfExtractIn,
    PdfExtractionOut,
)
from app.services import choukai_pdf as cpdf
from app.services import choukai_service as svc
from app.services import choukai_studio as studio

router = APIRouter(prefix="/choukai", tags=["choukai"])


@router.get("/catalog", response_model=ChoukaiCatalogOut)
def catalog(user: CurrentUser, db: DbSession, level: int | None = Query(default=None, ge=1, le=5),
            q: str | None = Query(default=None, max_length=80)):
    """Listening Studio: paket listening yang sudah dipublish dari Question Bank (semua user login)."""
    return svc.catalog(db, user, level, q)


@router.get("/catalog/{exam_id}", response_model=ChoukaiWorkspaceOut)
def catalog_item(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    """Workspace satu paket: navigasi Mondai dan soal. Tanpa kunci, transkrip, atau path storage."""
    return svc.workspace(db, user, exam_id)


@router.get("/templates", response_model=list[ChoukaiTemplateOut])
def templates(user: AdminUser, db: DbSession):
    return [svc.template_out(t) for t in svc.list_templates(db, user)]


@router.post("/templates", response_model=ChoukaiTemplateOut, status_code=status.HTTP_201_CREATED)
def create_template(body: ChoukaiTemplateIn, user: AdminUser, db: DbSession):
    t = svc.create_template(db, user, body)
    db.commit()
    return svc.template_out(t)


@router.get("/exams", response_model=list[ChoukaiExamSummary])
def list_exams(user: AdminUser, db: DbSession):
    return svc.list_exams(db, user)


@router.post("/exams", response_model=ChoukaiExamOut, status_code=status.HTTP_201_CREATED)
def create_exam(body: ChoukaiExamCreate, user: AdminUser, db: DbSession):
    """Buat materi dari audio Media Library yang sudah ditranskripsi, lalu deteksi Mondai dan nomor soal."""
    e = svc.create_exam(db, user, body)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.get("/exams/{exam_id}", response_model=ChoukaiExamOut)
def get_exam(exam_id: uuid.UUID, user: AdminUser, db: DbSession):
    return svc.exam_out(svc.own_exam(db, user, exam_id))


@router.post("/exams/{exam_id}/detect", response_model=ChoukaiExamOut)
def detect(exam_id: uuid.UUID, body: ChoukaiDetectIn, user: AdminUser, db: DbSession):
    e = svc.redetect(db, user, exam_id, body)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.post("/enroll", response_model=list[ChoukaiExamSummary])
def enroll(user: AdminUser, db: DbSession):
    """Audio choukai utuh (>= 15 menit) yang belum jadi materi langsung masuk alur otomatis."""
    svc.enroll_existing(db, user)
    db.commit()
    return svc.list_exams(db, user)


@router.post("/exams/{exam_id}/retry", response_model=ChoukaiExamOut)
def retry(exam_id: uuid.UUID, user: AdminUser, db: DbSession):
    """Ulangi transkripsi atau deteksi untuk materi yang masih diproses atau gagal."""
    e = svc.retry_processing(db, user, exam_id)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.post("/exams/{exam_id}/accept-review", response_model=ChoukaiExamOut)
def accept_review(exam_id: uuid.UUID, user: AdminUser, db: DbSession):
    """Terima semua batas soal yang terdeteksi (setelah dicek) agar materi bisa langsung dipakai."""
    e = svc.accept_review(db, user, exam_id)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.put("/exams/{exam_id}/keys", response_model=ChoukaiExamOut)
def set_keys(exam_id: uuid.UUID, body: ChoukaiKeysIn, user: AdminUser, db: DbSession):
    """Isi kunci jawaban banyak soal sekaligus; bila sudah dipublish, Question Bank ikut diperbarui."""
    e = svc.set_keys(db, user, exam_id, body.keys, body.source)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.post("/exams/{exam_id}/publish", response_model=ChoukaiExamOut)
def publish(exam_id: uuid.UUID, user: AdminUser, db: DbSession, body: ChoukaiPublishIn | None = None):
    """Publish materi dan masukkan soalnya ke Question Bank (Listening) di folder tujuan. Aman diulang."""
    e = svc.publish(db, user, exam_id, True, body.question_bank_folder_id if body else None)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.post("/exams/{exam_id}/unpublish", response_model=ChoukaiExamOut)
def unpublish(exam_id: uuid.UUID, user: AdminUser, db: DbSession):
    e = svc.publish(db, user, exam_id, False)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.delete("/exams/{exam_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_exam(exam_id: uuid.UUID, user: AdminUser, db: DbSession):
    svc.delete_exam(db, user, exam_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/questions/{question_id}", response_model=ChoukaiQuestionOut)
def patch_question(question_id: uuid.UUID, body: ChoukaiQuestionPatch, user: AdminUser, db: DbSession):
    q = svc.patch_question(db, user, question_id, body)
    db.commit()
    db.refresh(q)
    return q


@router.get("/exams/{exam_id}/learning", response_model=LearningViewOut)
def learning(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.learning_view(db, user, exam_id)


@router.get("/exams/{exam_id}/exam", response_model=ExamViewOut)
def exam_mode(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    """Isi Exam Mode tanpa transkrip, kunci, atau pembahasan."""
    return svc.exam_view(db, user, exam_id)


@router.post("/exams/{exam_id}/attempts", response_model=AttemptOut)
def start_attempt(exam_id: uuid.UUID, body: AttemptStart, user: CurrentUser, db: DbSession):
    """Mulai atau lanjutkan sesi Exam/Learning Mode (satu sesi berjalan per materi dan mode)."""
    a = svc.start_attempt(db, user, exam_id, body)
    db.commit()
    db.refresh(a)
    return svc.attempt_out(db, a)


@router.get("/exams/{exam_id}/attempts", response_model=list[AttemptSummary])
def list_attempts(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.list_attempts(db, user, exam_id)


@router.get("/attempts/{attempt_id}", response_model=AttemptOut)
def get_attempt(attempt_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.attempt_out(db, svc.own_attempt(db, user, attempt_id))


@router.patch("/attempts/{attempt_id}", response_model=AttemptOut)
def patch_attempt(attempt_id: uuid.UUID, body: AttemptPatch, user: CurrentUser, db: DbSession):
    """Simpan otomatis jawaban, tanda, dan posisi soal."""
    try:
        a = svc.patch_attempt(db, user, attempt_id, body)
    except HTTPException as e:
        if e.detail.get("code") == "choukai_time_up":
            db.commit()          # simpan penilaian otomatis sebelum menolak
        raise
    db.commit()
    db.refresh(a)
    return svc.attempt_out(db, a)


@router.post("/attempts/{attempt_id}/submit", response_model=AttemptOut)
def submit_attempt(attempt_id: uuid.UUID, user: CurrentUser, db: DbSession):
    """Kumpulkan dan nilai. Kunci dan pembahasan baru dikirim di sini."""
    a = svc.submit_attempt(db, user, attempt_id)
    db.commit()
    db.refresh(a)
    return svc.attempt_out(db, a)


# ------------------------------------------------------------------- Choukai Studio: deteksi file soal (PDF)

def _pdf_out(db, ext):
    from app.models import Document
    doc = db.get(Document, ext.document_id) if ext is not None and ext.document_id else None
    return studio.extraction_out(ext, doc)


@router.get("/exams/{exam_id}/pdf", response_model=PdfExtractionOut | None)
def get_pdf(exam_id: uuid.UUID, user: AdminUser, db: DbSession):
    exam = svc.own_exam(db, user, exam_id)
    return _pdf_out(db, studio.get_extraction(db, exam))


@router.post("/exams/{exam_id}/pdf", response_model=PdfExtractionOut, status_code=status.HTTP_202_ACCEPTED)
def extract_pdf(exam_id: uuid.UUID, body: PdfExtractIn, background: BackgroundTasks, user: AdminUser,
                db: DbSession):
    """Ekstrak soal Listening dan kunci 聴解 dari PDF (text layer, OCR untuk halaman scan), lalu gabungkan ke soal."""
    exam = svc.own_exam(db, user, exam_id)
    ext = studio.start_extraction(db, user, exam, body.document_id, body.page_from, body.page_to, body.listening_only)
    db.commit()
    background.add_task(studio.run_extraction, ext.id)
    return _pdf_out(db, ext)


@router.post("/exams/{exam_id}/pdf/apply", response_model=PdfExtractionOut)
def apply_pdf(exam_id: uuid.UUID, user: AdminUser, db: DbSession):
    """Terapkan ulang hasil PDF (mis. setelah deteksi ulang audio). Edit manual tetap dipertahankan."""
    exam = svc.own_exam(db, user, exam_id)
    ext = studio.reapply(db, user, exam)
    db.commit()
    return _pdf_out(db, ext)


@router.get("/documents/{document_id}/pages/{page}/preview")
def pdf_page_preview(document_id: uuid.UUID, page: int, user: AdminUser, db: DbSession):
    """Pratinjau satu halaman PDF (PNG) untuk mengoreksi hasil ekstraksi."""
    from app.services.storage import get_storage
    doc = studio.own_pdf(db, user, document_id)
    try:
        png = cpdf.render_png(get_storage(doc.storage_backend).get(doc.storage_key), page)
    except cpdf.PdfReadError as e:
        raise HTTPException(404, detail={"code": "page_not_found", "message": str(e)}) from e
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})
