"""Materi Choukai: template, deteksi struktur dari transkrip yang sudah ada, koreksi manual, publish.

Deteksi berjalan di backend di atas transcript_segments hasil worker (tidak mengunduh ulang audio). Satu media
hanya punya satu materi; deteksi ulang mengganti struktur lama dalam satu transaksi, kecuali materi sudah
dipublish (harus di-unpublish dulu supaya sesi ujian yang berjalan tidak berubah di tengah jalan).
"""
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from app.models import MediaAsset, Transcript, TranscriptionJob, TranscriptSegment, TranscriptTopic, User
from app.models.choukai import ChoukaiExam, ChoukaiQuestion, ChoukaiSection, ChoukaiTemplate
from app.models.enums import MediaKind, TranscriptionStatus
from app.schemas.choukai import (
    ChoukaiDetectIn, ChoukaiExamCreate, ChoukaiExamOut, ChoukaiExamSummary, ChoukaiQuestionPatch, ChoukaiTemplateIn,
    ChoukaiTemplateOut, ExamClipOut, ExamViewOut, LearningQuestionOut, LearningSegmentOut, LearningViewOut, ScoreIn,
    ScoreOut, ScoreQuestionOut, ScoreSectionOut,
)
from app.services import choukai_structure as cs
from app.services.media_service import own_asset


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _now() -> datetime:
    return datetime.now(UTC)


# --------------------------------------------------------------------------------------------- template

def template_out(t: ChoukaiTemplate) -> ChoukaiTemplateOut:
    out = ChoukaiTemplateOut.model_validate(t)
    out.is_system = t.owner_id is None
    return out


def list_templates(db: Session, user: User) -> list[ChoukaiTemplate]:
    return list(db.scalars(select(ChoukaiTemplate).where(
        ChoukaiTemplate.is_active.is_(True),
        or_(ChoukaiTemplate.owner_id.is_(None), ChoukaiTemplate.owner_id == user.id))
        .order_by(ChoukaiTemplate.owner_id.is_(None).desc(), ChoukaiTemplate.title)))


def readable_template(db: Session, user: User, template_id: uuid.UUID) -> ChoukaiTemplate:
    t = db.get(ChoukaiTemplate, template_id)
    if t is None or (t.owner_id is not None and t.owner_id != user.id):
        raise _err(404, "choukai_template_not_found", "Template Choukai tidak ditemukan")
    return t


def create_template(db: Session, user: User, body: ChoukaiTemplateIn) -> ChoukaiTemplate:
    try:
        tpl = cs.ChoukaiTemplate.from_dict({"code": body.code, "sections": [s.model_dump() for s in body.sections]})
    except ValueError as e:
        raise _err(422, "invalid_template", str(e)) from None
    if db.scalar(select(ChoukaiTemplate.id).where(ChoukaiTemplate.owner_id == user.id,
                                                  ChoukaiTemplate.code == body.code)):
        raise _err(409, "template_code_exists", "Kode template sudah dipakai")
    t = ChoukaiTemplate(owner_id=user.id, code=body.code, title=body.title, jlpt_level=body.jlpt_level,
                        source_year=body.source_year, sections=[s.model_dump() for s in body.sections],
                        total_questions=tpl.total_questions)
    db.add(t)
    db.flush()
    return t


def _engine_template(t: ChoukaiTemplate) -> cs.ChoukaiTemplate:
    return cs.ChoukaiTemplate.from_dict({"code": t.code, "sections": t.sections})


# ------------------------------------------------------------------------------------------------- exam

def own_exam(db: Session, user: User, exam_id: uuid.UUID) -> ChoukaiExam:
    e = db.get(ChoukaiExam, exam_id)
    if e is None or e.owner_id != user.id:
        raise _err(404, "choukai_exam_not_found", "Materi Choukai tidak ditemukan")
    return e


def _latest_transcript(db: Session, user: User, media: MediaAsset) -> Transcript:
    tr = db.scalar(select(Transcript).join(TranscriptionJob, Transcript.job_id == TranscriptionJob.id).where(
        Transcript.media_id == media.id, TranscriptionJob.user_id == user.id,
        TranscriptionJob.status == TranscriptionStatus.COMPLETED).order_by(TranscriptionJob.completed_at.desc()
                                                                          .nulls_last()).limit(1))
    if tr is None:
        raise _err(409, "transcript_required",
                   "Audio ini belum punya transkrip selesai. Jalankan transkripsi (bahasa Jepang) dulu.")
    return tr


def _segments(db: Session, tr: Transcript) -> list[dict]:
    rows = db.scalars(select(TranscriptSegment).where(TranscriptSegment.transcript_id == tr.id)
                      .order_by(TranscriptSegment.sequence_number))
    return [{"start_time": s.start_time, "end_time": s.end_time, "text": s.text, "confidence": s.confidence}
            for s in rows]


def _apply_detection(db: Session, exam: ChoukaiExam, template: ChoukaiTemplate, tr: Transcript,
                     media: MediaAsset, include_marker: bool) -> None:
    result = cs.detect_structure(_segments(db, tr), _engine_template(template),
                                 cs.DetectionConfig(include_marker_in_clip=include_marker),
                                 audio_duration=media.duration_seconds)
    for sec in list(exam.sections):        # ganti struktur lama (cascade menghapus soal)
        exam.sections.remove(sec)
    db.flush()
    for s in result.sections:
        section = ChoukaiSection(mondai_number=s.mondai, question_count=s.expected_questions, status=s.status,
                                 start_time=s.start_time, end_time=s.end_time, example_start=s.example_start,
                                 marker_confidence=s.marker_confidence)
        exam.sections.append(section)
        for q in s.questions:
            original = {k: getattr(q, k) for k in ("status", "marker_start", "audio_start", "audio_end", "speech_end",
                                                    "next_marker_start", "marker_text", "overall_confidence")}
            section.questions.append(ChoukaiQuestion(
                exam_id=exam.id, question_number=q.number, status=q.status, marker_start=q.marker_start,
                audio_start=q.audio_start, audio_end=q.audio_end, speech_end=q.speech_end,
                next_marker_start=q.next_marker_start, marker_text=q.marker_text, marker_raw=q.marker_raw,
                marker_confidence=q.marker_confidence, sequence_confidence=q.sequence_confidence,
                boundary_confidence=q.boundary_confidence, overall_confidence=q.overall_confidence,
                needs_review=q.needs_review, ai_original=original))
    exam.template_id = template.id
    exam.transcript_id = tr.id
    exam.total_questions = result.total_expected
    exam.detected_questions = result.total_detected
    exam.total_duration = media.duration_seconds or max(
        [s.end_time for s in result.sections if s.end_time is not None], default=None)
    exam.anomalies = [{"code": a.code, "message": a.message, "time": a.time, "mondai": a.mondai,
                       "question": a.question} for a in result.anomalies]
    exam.status = result.status
    exam.detected_at = _now()


def create_exam(db: Session, user: User, body: ChoukaiExamCreate) -> ChoukaiExam:
    media = own_asset(db, user, body.media_id)
    if media.kind not in (MediaKind.AUDIO, MediaKind.VIDEO):
        raise _err(422, "not_audio", "Materi Choukai harus dari file audio atau video")
    if db.scalar(select(ChoukaiExam.id).where(ChoukaiExam.media_id == media.id)):
        raise _err(409, "choukai_exam_exists", "Audio ini sudah menjadi materi Choukai. Gunakan deteksi ulang.")
    template = readable_template(db, user, body.template_id)
    tr = _latest_transcript(db, user, media)
    exam = ChoukaiExam(owner_id=user.id, media_id=media.id, template_id=template.id,
                       title=(body.title or media.title)[:160], jlpt_level=template.jlpt_level)
    db.add(exam)
    db.flush()
    _apply_detection(db, exam, template, tr, media, body.include_marker_in_clip)
    db.flush()
    return exam


def redetect(db: Session, user: User, exam_id: uuid.UUID, body: ChoukaiDetectIn) -> ChoukaiExam:
    exam = own_exam(db, user, exam_id)
    if exam.status == "published":
        raise _err(409, "choukai_exam_published", "Materi sudah dipublish. Batalkan publish sebelum deteksi ulang.")
    template = readable_template(db, user, body.template_id or exam.template_id)
    media = own_asset(db, user, exam.media_id)
    _apply_detection(db, exam, template, _latest_transcript(db, user, media), media, body.include_marker_in_clip)
    db.flush()
    return exam


def _recompute_status(exam: ChoukaiExam) -> None:
    if exam.status == "published":
        return
    qs = [q for s in exam.sections for q in s.questions]
    exam.detected_questions = sum(1 for q in qs if q.status != "missing")
    ok = qs and all(q.status != "missing" and not q.needs_review for q in qs)
    exam.status = "ready" if ok else "needs_review"


def patch_question(db: Session, user: User, question_id: uuid.UUID, body: ChoukaiQuestionPatch) -> ChoukaiQuestion:
    q = db.get(ChoukaiQuestion, question_id)
    if q is None:
        raise _err(404, "choukai_question_not_found", "Soal Choukai tidak ditemukan")
    exam = own_exam(db, user, q.exam_id)
    if exam.status == "published":
        raise _err(409, "choukai_exam_published", "Materi sudah dipublish. Batalkan publish sebelum mengoreksi.")
    data = body.model_dump(exclude_unset=True)
    start = data.get("audio_start", q.audio_start)
    end = data.get("audio_end", q.audio_end)
    if (start is None) != (end is None) or (start is not None and end <= start):
        raise _err(422, "invalid_clip", "audio_start dan audio_end harus diisi berpasangan dan end > start")
    if exam.total_duration and end is not None and end > exam.total_duration + 0.5:
        raise _err(422, "invalid_clip", "audio_end melewati durasi audio")
    option_count = data.get("option_count", q.option_count)
    correct = data.get("correct_option", q.correct_option)
    if correct is not None and correct > option_count:
        raise _err(422, "invalid_option", "Kunci jawaban melebihi jumlah pilihan")
    if "audio_start" in data or "audio_end" in data:
        q.audio_start, q.audio_end = start, end
        q.status = "corrected"
        q.corrected_at = _now()
    for k in ("question_text", "option_count", "correct_option", "answer_source", "explanation"):
        if k in data:
            setattr(q, k, data[k])
    if q.correct_option is not None and q.answer_source == "unavailable":
        q.answer_source = "ai_suggested"    # kunci tanpa sumber jelas tidak dianggap resmi
    if body.mark_reviewed and q.audio_start is not None:
        q.needs_review = False
    db.flush()
    _recompute_status(exam)
    db.flush()
    return q


def publish(db: Session, user: User, exam_id: uuid.UUID, published: bool) -> ChoukaiExam:
    exam = own_exam(db, user, exam_id)
    if not published:
        if exam.status == "published":
            exam.status = "ready"
            exam.published_at = None
            _recompute_status(exam)
        return exam
    _recompute_status(exam)
    if exam.status != "ready":
        raise _err(409, "choukai_exam_not_ready",
                   "Masih ada soal yang hilang atau perlu ditinjau. Koreksi dulu sebelum publish.")
    exam.status = "published"
    exam.published_at = _now()
    db.flush()
    return exam


def delete_exam(db: Session, user: User, exam_id: uuid.UUID) -> None:
    """Hapus struktur saja. File audio dan transkrip di Media Library tidak disentuh."""
    db.delete(own_exam(db, user, exam_id))
    db.flush()


def list_exams(db: Session, user: User) -> list[ChoukaiExamSummary]:
    exams = db.scalars(select(ChoukaiExam).where(ChoukaiExam.owner_id == user.id)
                       .options(selectinload(ChoukaiExam.sections).selectinload(ChoukaiSection.questions))
                       .order_by(ChoukaiExam.created_at.desc())).all()
    return [summary_out(e) for e in exams]


def summary_out(e: ChoukaiExam) -> ChoukaiExamSummary:
    out = ChoukaiExamSummary.model_validate(e)
    out.review_count = sum(1 for s in e.sections for q in s.questions if q.needs_review or q.status == "missing")
    return out


def exam_out(e: ChoukaiExam) -> ChoukaiExamOut:
    out = ChoukaiExamOut.model_validate(e)
    out.review_count = sum(1 for s in e.sections for q in s.questions if q.needs_review or q.status == "missing")
    return out


# ------------------------------------------------------------------------------------- mode belajar/ujian

def _ordered_questions(exam: ChoukaiExam) -> list[tuple[ChoukaiSection, ChoukaiQuestion]]:
    return [(s, q) for s in exam.sections for q in s.questions]


def _sections_brief(exam: ChoukaiExam) -> list[dict]:
    return [{"mondai_number": s.mondai_number, "question_count": s.question_count} for s in exam.sections]


def learning_view(db: Session, user: User, exam_id: uuid.UUID) -> LearningViewOut:
    """Learning Mode: klip, transkrip per soal, topik, kunci dan pembahasan (bila ada)."""
    exam = own_exam(db, user, exam_id)
    segs: list[TranscriptSegment] = []
    topics: list[TranscriptTopic] = []
    if exam.transcript_id:
        segs = list(db.scalars(select(TranscriptSegment).where(TranscriptSegment.transcript_id == exam.transcript_id)
                               .order_by(TranscriptSegment.start_time)))
        topics = list(db.scalars(select(TranscriptTopic).where(TranscriptTopic.transcript_id == exam.transcript_id)
                                 .order_by(TranscriptTopic.start_time)))
    out = []
    for s, q in _ordered_questions(exam):
        item = LearningQuestionOut(
            id=q.id, mondai_number=s.mondai_number, question_number=q.question_number, audio_start=q.audio_start,
            audio_end=q.audio_end, speech_end=q.speech_end, question_text=q.question_text,
            option_count=q.option_count, correct_option=q.correct_option, answer_source=q.answer_source,
            explanation=q.explanation)
        if q.audio_start is not None and q.audio_end is not None:
            a, b = q.audio_start, q.audio_end
            item.segments = [LearningSegmentOut(start_time=g.start_time, end_time=g.end_time, text=g.text)
                             for g in segs if g.start_time >= a - 0.05 and g.start_time < b]
            item.topics = [t.title for t in topics if t.start_time < b and t.end_time > a]
        out.append(item)
    return LearningViewOut(exam_id=exam.id, media_id=exam.media_id, title=exam.title, status=exam.status,
                           sections=_sections_brief(exam), questions=out)


def exam_view(db: Session, user: User, exam_id: uuid.UUID) -> ExamViewOut:
    """Exam Mode: dibatasi di server, hanya klip. Butuh struktur lengkap (ready/published)."""
    exam = own_exam(db, user, exam_id)
    if exam.status not in ("ready", "published"):
        raise _err(409, "choukai_exam_not_ready",
                   "Struktur materi belum lengkap. Tinjau soal yang hilang sebelum memakai Exam Mode.")
    clips = [ExamClipOut(id=q.id, mondai_number=s.mondai_number, question_number=q.question_number,
                         audio_start=q.audio_start, audio_end=q.audio_end, option_count=q.option_count)
             for s, q in _ordered_questions(exam) if q.audio_start is not None and q.audio_end is not None]
    span = (clips[-1].audio_end - clips[0].audio_start) if clips else 0.0
    # Waktu ujian = panjang audio dari soal pertama sampai akhir + 10% cadangan, dibulatkan ke menit
    limit = max(60, int(((span * 1.1) // 60 + 1) * 60))
    return ExamViewOut(exam_id=exam.id, media_id=exam.media_id, title=exam.title, total_duration=exam.total_duration,
                       time_limit_seconds=limit, sections=_sections_brief(exam), questions=clips)


def score(db: Session, user: User, exam_id: uuid.UUID, body: ScoreIn) -> ScoreOut:
    exam = own_exam(db, user, exam_id)
    qs, secs = [], {}
    for s, q in _ordered_questions(exam):
        sel = body.answers.get(q.id)
        if sel is not None and not 1 <= sel <= q.option_count:
            raise _err(422, "invalid_answer", f"Jawaban Mondai {s.mondai_number} soal {q.question_number} tidak sah")
        if sel is None:
            res = "unanswered"
        elif q.correct_option is None:
            res = "no_key"
        else:
            res = "correct" if sel == q.correct_option else "wrong"
        qs.append(ScoreQuestionOut(id=q.id, mondai_number=s.mondai_number, question_number=q.question_number,
                                   selected=sel, correct_option=q.correct_option, answer_source=q.answer_source,
                                   result=res, explanation=q.explanation))
        st = secs.setdefault(s.mondai_number, ScoreSectionOut(mondai_number=s.mondai_number, total=0, correct=0,
                                                              answered=0, with_key=0))
        st.total += 1
        st.answered += sel is not None
        st.correct += res == "correct"
        st.with_key += q.correct_option is not None
    with_key = sum(s.with_key for s in secs.values())
    correct = sum(s.correct for s in secs.values())
    return ScoreOut(total=len(qs), answered=sum(s.answered for s in secs.values()), correct=correct,
                    with_key=with_key, accuracy=round(correct / with_key, 4) if with_key else None,
                    sections=list(secs.values()), questions=qs)
