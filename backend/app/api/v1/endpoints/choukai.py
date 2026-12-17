"""Endpoint materi Choukai (聴解): template, deteksi struktur, koreksi manual, publish.

Konvensi MANABI: prefix /api/v1, auth cookie JWT (CurrentUser), error {code, message}. Semua data milik user;
template sistem (owner NULL) hanya bisa dibaca.
"""
import uuid

from fastapi import APIRouter, Response, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.choukai import (
    ChoukaiDetectIn, ChoukaiExamCreate, ChoukaiExamOut, ChoukaiExamSummary, ChoukaiQuestionOut, ChoukaiQuestionPatch,
    ChoukaiTemplateIn, ChoukaiTemplateOut, ExamViewOut, LearningViewOut, ScoreIn, ScoreOut,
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


@router.post("/exams/{exam_id}/publish", response_model=ChoukaiExamOut)
def publish(exam_id: uuid.UUID, user: CurrentUser, db: DbSession):
    e = svc.publish(db, user, exam_id, True)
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


@router.post("/exams/{exam_id}/score", response_model=ScoreOut)
def score(exam_id: uuid.UUID, body: ScoreIn, user: CurrentUser, db: DbSession):
    """Nilai jawaban setelah submit. Kunci dan pembahasan baru dikirim di sini."""
    return svc.score(db, user, exam_id, body)
