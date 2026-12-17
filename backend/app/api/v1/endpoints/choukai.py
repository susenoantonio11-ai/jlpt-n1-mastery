"""Endpoint materi Choukai (聴解): template, deteksi struktur, koreksi manual, publish.

Konvensi MANABI: prefix /api/v1, auth cookie JWT (CurrentUser), error {code, message}. Semua data milik user;
template sistem (owner NULL) hanya bisa dibaca.
"""
import uuid

from fastapi import APIRouter, HTTPException, Response, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.choukai import (
    AttemptOut, AttemptPatch, AttemptStart, AttemptSummary, ChoukaiDetectIn, ChoukaiExamCreate, ChoukaiExamOut,
    ChoukaiExamSummary, ChoukaiKeysIn, ChoukaiPublishIn, ChoukaiQuestionOut, ChoukaiQuestionPatch, ChoukaiTemplateIn,
    ChoukaiTemplateOut, ExamViewOut,
    LearningViewOut,
)
from app.services import choukai_service as svc

router = APIRouter(prefix="/choukai", tags=["choukai"])


@router.get("/templates", response_model=list[ChoukaiTemplateOut])
def templates(user: CurrentUser, db: DbSession):
    return [svc.template_out(t) for t in svc.list_templates(db, user)]


@router.post("/templates", response_model=ChoukaiTemplateOut, status_code=status.HTTP_201_CREATED)
def create_template(body: ChoukaiTemplateIn, user: CurrentUser, db: DbSession):
    t = svc.create_template(db, user, body)
    db.commit()
    return svc.template_out(t)


@router.get("/exams", response_model=list[ChoukaiExamSummary])
def list_exams(user: CurrentUser, db: DbSession):
    return svc.list_exams(db, user)


@router.post("/exams", response_model=ChoukaiExamOut, status_code=status.HTTP_201_CREATED)
def create_exam(body: ChoukaiExamCreate, user: CurrentUser, db: DbSession):
    """Buat materi dari audio Media Library yang sudah ditranskripsi, lalu deteksi Mondai dan nomor soal."""
    e = svc.create_exam(db, user, body)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.get("/exams/{exam_id}", response_model=ChoukaiExamOut)
def get_exam(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.exam_out(svc.own_exam(db, user, exam_id))


@router.post("/exams/{exam_id}/detect", response_model=ChoukaiExamOut)
def detect(exam_id: uuid.UUID, body: ChoukaiDetectIn, user: CurrentUser, db: DbSession):
    e = svc.redetect(db, user, exam_id, body)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.post("/enroll", response_model=list[ChoukaiExamSummary])
def enroll(user: CurrentUser, db: DbSession):
    """Audio choukai utuh (>= 15 menit) yang belum jadi materi langsung masuk alur otomatis."""
    svc.enroll_existing(db, user)
    db.commit()
    return svc.list_exams(db, user)


@router.post("/exams/{exam_id}/retry", response_model=ChoukaiExamOut)
def retry(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    """Ulangi transkripsi atau deteksi untuk materi yang masih diproses atau gagal."""
    e = svc.retry_processing(db, user, exam_id)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.post("/exams/{exam_id}/accept-review", response_model=ChoukaiExamOut)
def accept_review(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    """Terima semua batas soal yang terdeteksi (setelah dicek) agar materi bisa langsung dipakai."""
    e = svc.accept_review(db, user, exam_id)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.put("/exams/{exam_id}/keys", response_model=ChoukaiExamOut)
def set_keys(exam_id: uuid.UUID, body: ChoukaiKeysIn, user: CurrentUser, db: DbSession):
    """Isi kunci jawaban banyak soal sekaligus; bila sudah dipublish, Question Bank ikut diperbarui."""
    e = svc.set_keys(db, user, exam_id, body.keys, body.source)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.post("/exams/{exam_id}/publish", response_model=ChoukaiExamOut)
def publish(exam_id: uuid.UUID, user: CurrentUser, db: DbSession, body: ChoukaiPublishIn | None = None):
    """Publish materi dan masukkan soalnya ke Question Bank (Listening) di folder tujuan. Aman diulang."""
    e = svc.publish(db, user, exam_id, True, body.question_bank_folder_id if body else None)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.post("/exams/{exam_id}/unpublish", response_model=ChoukaiExamOut)
def unpublish(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    e = svc.publish(db, user, exam_id, False)
    db.commit()
    db.refresh(e)
    return svc.exam_out(e)


@router.delete("/exams/{exam_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_exam(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete_exam(db, user, exam_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/questions/{question_id}", response_model=ChoukaiQuestionOut)
def patch_question(question_id: uuid.UUID, body: ChoukaiQuestionPatch, user: CurrentUser, db: DbSession):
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
