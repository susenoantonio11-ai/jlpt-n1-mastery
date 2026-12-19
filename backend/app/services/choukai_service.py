"""Materi Choukai: template, deteksi struktur dari transkrip yang sudah ada, koreksi manual, publish.

Deteksi berjalan di backend di atas transcript_segments hasil worker (tidak mengunduh ulang audio). Satu media
hanya punya satu materi; deteksi ulang mengganti struktur lama dalam satu transaksi, kecuali materi sudah
dipublish (harus di-unpublish dulu supaya sesi ujian yang berjalan tidak berubah di tengah jalan).
"""
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import exists, func, or_, select
from sqlalchemy.orm import Session, object_session, selectinload

from app.models import MediaAsset, Question, QuestionOption, Transcript, TranscriptionJob, TranscriptSegment, TranscriptTopic, User
from app.models.choukai import (
    ChoukaiAttempt, ChoukaiExam, ChoukaiQuestion, ChoukaiResponse, ChoukaiSection, ChoukaiTemplate,
)
from app.models.enums import (
    AnswerOrigin, Category, MediaKind, SourceType, TranscriptionStatus, VerificationStatus,
)
from app.schemas.choukai import (
    AttemptOut, AttemptPatch, AttemptResponseOut, AttemptStart, ChoukaiDetectIn, ChoukaiExamCreate, ChoukaiExamOut,
    ChoukaiExamSummary, ChoukaiQuestionPatch, ChoukaiTemplateIn, ChoukaiTemplateOut, ExamClipOut, ExamViewOut,
    LearningQuestionOut, LearningSegmentOut, LearningViewOut, ScoreOut, ScoreQuestionOut, ScoreSectionOut,
)
from app.services import choukai_structure as cs
from app.services.media_service import own_asset, own_folder

OPTION_LABELS = ("1", "2", "3", "4", "5", "6")   # seperti lembar jawaban JLPT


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


DEFAULT_TEMPLATE_CODE = "jlpt-n1-listening-2015"
AUTO_MIN_SECONDS = 15 * 60        # audio sepanjang ini dianggap satu ujian choukai utuh


def default_template(db: Session, user: User) -> ChoukaiTemplate:
    """Template pilihan otomatis: template milik user yang terakhir dibuat, lalu template sistem N1."""
    t = db.scalar(select(ChoukaiTemplate).where(ChoukaiTemplate.owner_id == user.id,
                                                ChoukaiTemplate.is_active.is_(True))
                  .order_by(ChoukaiTemplate.created_at.desc()).limit(1))
    t = t or db.scalar(select(ChoukaiTemplate).where(ChoukaiTemplate.owner_id.is_(None),
                                                     ChoukaiTemplate.code == DEFAULT_TEMPLATE_CODE))
    t = t or db.scalar(select(ChoukaiTemplate).where(ChoukaiTemplate.owner_id.is_(None)).limit(1))
    if t is None:
        raise _err(409, "choukai_template_missing", "Belum ada template struktur Choukai")
    return t


def readable_template(db: Session, user: User, template_id: uuid.UUID | None) -> ChoukaiTemplate:
    if template_id is None:
        return default_template(db, user)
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
    tr = _find_transcript(db, user, media)
    if tr is None:
        raise _err(409, "transcript_required",
                   "Audio ini belum punya transkrip selesai. Jalankan transkripsi (bahasa Jepang) dulu.")
    return tr


def _find_transcript(db: Session, user: User, media: MediaAsset) -> Transcript | None:
    return db.scalar(select(Transcript).join(TranscriptionJob, Transcript.job_id == TranscriptionJob.id).where(
        Transcript.media_id == media.id, TranscriptionJob.user_id == user.id,
        TranscriptionJob.status == TranscriptionStatus.COMPLETED).order_by(TranscriptionJob.completed_at.desc()
                                                                          .nulls_last()).limit(1))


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
    from app.services import choukai_studio as studio
    saved = studio.snapshot(exam)           # isi soal (teks, pilihan, kunci) tidak ikut hilang saat deteksi ulang
    for sec in list(exam.sections):        # ganti struktur lama (cascade menghapus soal)
        exam.sections.remove(sec)
    db.flush()
    option_counts = {int(x["mondai"]): int(x.get("option_count") or 4) for x in (template.sections or [])}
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
                needs_review=q.needs_review, ai_original=original,
                option_count=option_counts.get(s.mondai, 4)))   # JLPT N1 Mondai 4: pilihan 1–3
    studio.restore(exam, saved)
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
    db.flush()     # soal Choukai harus tersimpan sebelum Question Bank merujuknya (choukai_question_id)


def create_exam(db: Session, user: User, body: ChoukaiExamCreate) -> ChoukaiExam:
    media = own_asset(db, user, body.media_id)
    if media.kind not in (MediaKind.AUDIO, MediaKind.VIDEO):
        raise _err(422, "not_audio", "Materi Choukai harus dari file audio atau video")
    if db.scalar(select(ChoukaiExam.id).where(ChoukaiExam.media_id == media.id)):
        raise _err(409, "choukai_exam_exists", "Audio ini sudah menjadi materi Choukai. Gunakan deteksi ulang.")
    template = readable_template(db, user, body.template_id)
    exam = ChoukaiExam(owner_id=user.id, media_id=media.id, template_id=template.id, status="processing",
                       title=(body.title or media.title)[:160], jlpt_level=template.jlpt_level,
                       question_bank_folder_id=media.folder_id, auto_publish=body.auto_publish)
    db.add(exam)
    db.flush()
    tr = _find_transcript(db, user, media)
    if tr is None:
        _ensure_transcription(db, user, media)     # deteksi berjalan otomatis setelah transkripsi selesai
    else:
        _apply_detection(db, exam, template, tr, media, body.include_marker_in_clip)
        _auto_publish(db, user, exam)
    db.flush()
    return exam


def _ensure_transcription(db: Session, user: User, media: MediaAsset) -> None:
    from app.schemas.transcription import TranscriptionCreate
    from app.services import transcription_service
    transcription_service.create_job(db, user, TranscriptionCreate(media_id=media.id, language="ja"))


def _auto_publish(db: Session, user: User, exam: ChoukaiExam) -> None:
    """Struktur lengkap + auto_publish: soal langsung masuk Question Bank di folder audio (tanpa tombol)."""
    if exam.auto_publish and exam.status == "ready":
        publish(db, user, exam.id, True)


def auto_enroll(db: Session, user: User, media: MediaAsset) -> ChoukaiExam | None:
    """Audio choukai utuh (>= 15 menit) yang baru diupload langsung masuk alur otomatis:
    transkripsi -> deteksi Mondai/soal -> Question Bank. Aman dipanggil berulang."""
    if media.kind not in (MediaKind.AUDIO, MediaKind.VIDEO) or (media.duration_seconds or 0) < AUTO_MIN_SECONDS:
        return None
    if db.scalar(select(ChoukaiExam.id).where(ChoukaiExam.media_id == media.id)) is not None:
        return None
    return create_exam(db, user, ChoukaiExamCreate(media_id=media.id))


def enroll_existing(db: Session, user: User) -> int:
    """Daftarkan audio panjang milik user yang belum menjadi materi Choukai (mis. diupload sebelum fitur ini)."""
    taken = select(ChoukaiExam.media_id)
    assets = db.scalars(select(MediaAsset).where(
        MediaAsset.owner_id == user.id, MediaAsset.kind.in_((MediaKind.AUDIO, MediaKind.VIDEO)),
        MediaAsset.duration_seconds >= AUTO_MIN_SECONDS, MediaAsset.id.not_in(taken))).all()
    for a in assets:
        create_exam(db, user, ChoukaiExamCreate(media_id=a.id))
    return len(assets)


def on_transcript_ready(db: Session, media_id: uuid.UUID) -> None:
    """Dipanggil setelah transkripsi selesai: materi yang menunggu langsung dideteksi lalu (bila lengkap) dipublish."""
    exam = db.scalar(select(ChoukaiExam).where(ChoukaiExam.media_id == media_id))
    if exam is None or exam.status not in ("processing", "failed"):
        return
    user = db.get(User, exam.owner_id)
    media = db.get(MediaAsset, media_id)
    tr = _find_transcript(db, user, media) if user and media else None
    if tr is None:
        return
    _apply_detection(db, exam, db.get(ChoukaiTemplate, exam.template_id), tr, media, True)
    db.flush()
    _auto_publish(db, user, exam)
    db.flush()


def retry_processing(db: Session, user: User, exam_id: uuid.UUID) -> ChoukaiExam:
    exam = own_exam(db, user, exam_id)
    media = own_asset(db, user, exam.media_id)
    if _find_transcript(db, user, media) is not None:
        if exam.status in ("processing", "failed"):
            on_transcript_ready(db, media.id)
        return exam
    exam.status = "processing"
    _ensure_transcription(db, user, media)
    db.flush()
    return exam


def redetect(db: Session, user: User, exam_id: uuid.UUID, body: ChoukaiDetectIn) -> ChoukaiExam:
    exam = own_exam(db, user, exam_id)
    if exam.status == "published":
        raise _err(409, "choukai_exam_published", "Materi sudah dipublish. Batalkan publish sebelum deteksi ulang.")
    template = readable_template(db, user, body.template_id or exam.template_id)
    media = own_asset(db, user, exam.media_id)
    _apply_detection(db, exam, template, _latest_transcript(db, user, media), media, body.include_marker_in_clip)
    _auto_publish(db, user, exam)      # hasil lengkap langsung masuk Question Bank, sama seperti alur otomatis
    db.flush()
    return exam


def _recompute_status(exam: ChoukaiExam) -> None:
    if exam.status in ("published", "processing", "failed"):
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
    data = body.model_dump(exclude_unset=True)
    if exam.status == "published" and ("audio_start" in data or "audio_end" in data):
        raise _err(409, "choukai_exam_published", "Materi sudah dipublish. Batalkan publish sebelum mengubah batas klip.")
    start = data.get("audio_start", q.audio_start)
    end = data.get("audio_end", q.audio_end)
    if (start is None) != (end is None) or (start is not None and end <= start):
        raise _err(422, "invalid_clip", "audio_start dan audio_end harus diisi berpasangan dan end > start")
    if exam.total_duration and end is not None and end > exam.total_duration + 0.5:
        raise _err(422, "invalid_clip", "audio_end melewati durasi audio")
    from app.services import choukai_studio as studio
    if "options" in data:
        data["options"] = [{"position": i + 1, "text": (o.get("text") or "").strip()} for i, o in
                           enumerate(data["options"] or [])]
        if any(o["text"] for o in data["options"]):
            data.setdefault("option_count", len(data["options"]))
            if data["option_count"] != len(data["options"]):
                raise _err(422, "invalid_option", "Jumlah teks pilihan harus sama dengan jumlah pilihan")
        else:
            data["options"] = []
    elif "option_count" in data and q.options and data["option_count"] != len(q.options):
        raise _err(422, "invalid_option", "Ubah teks pilihan bersama jumlah pilihan")
    option_count = data.get("option_count", q.option_count)
    correct = data.get("correct_option", q.correct_option)
    if correct is not None and correct > option_count:
        raise _err(422, "invalid_option", "Kunci jawaban melebihi jumlah pilihan")
    if "audio_start" in data or "audio_end" in data:
        q.audio_start, q.audio_end = start, end
        q.status = "corrected"
        q.corrected_at = _now()
    for k in ("question_text", "option_count", "explanation", "instruction", "form_type", "options"):
        if k in data:
            setattr(q, k, data[k])
    if "correct_option" in data or "key_status" in data or "answer_source" in data:
        status = data.get("key_status") or {"verified": "manually_verified", "ai_suggested": "uncertain"}.get(
            data.get("answer_source") or "", "uncertain" if "correct_option" in data else q.key_status)
        studio.set_key(q, correct, status)
    if body.mark_reviewed and q.audio_start is not None:
        q.needs_review = False
    db.flush()
    _recompute_status(exam)
    db.flush()
    if exam.status == "published":
        _sync_to_bank(db, user, exam)        # kunci/teks baru langsung ikut di Question Bank
    else:
        _auto_publish(db, user, exam)
    return q


def accept_review(db: Session, user: User, exam_id: uuid.UUID) -> ChoukaiExam:
    """User sudah mendengar dan menerima semua batas yang terdeteksi: tanda tinjau dihapus sekaligus.
    Soal yang hilang tetap harus diisi manual; bila semuanya lengkap, materi langsung masuk Question Bank."""
    exam = own_exam(db, user, exam_id)
    for _, q in _ordered_questions(exam):
        if q.status != "missing" and q.audio_start is not None:
            q.needs_review = False
    db.flush()
    _recompute_status(exam)
    db.flush()
    _auto_publish(db, user, exam)
    return exam


def set_keys(db: Session, user: User, exam_id: uuid.UUID, keys: dict[uuid.UUID, int | None],
             source: str) -> ChoukaiExam:
    """Isi banyak kunci sekaligus (mis. dari lembar kunci resmi). Tidak mengubah batas klip."""
    exam = own_exam(db, user, exam_id)
    qmap = {q.id: q for _, q in _ordered_questions(exam)}
    for qid, opt in keys.items():
        q = qmap.get(qid)
        if q is None:
            raise _err(422, "invalid_question", "Soal tidak termasuk materi ini")
        if opt is not None and not 1 <= opt <= q.option_count:
            raise _err(422, "invalid_option", f"Kunci soal {q.question_number} melebihi jumlah pilihan")
        from app.services import choukai_studio as studio
        studio.set_key(q, opt, "manually_verified" if source == "verified" else "uncertain")
    db.flush()
    if exam.status == "published":
        _sync_to_bank(db, user, exam)
    return exam


def publish(db: Session, user: User, exam_id: uuid.UUID, published: bool,
            folder_id: uuid.UUID | None = None) -> ChoukaiExam:
    """Publish = materi siap dipakai DAN soalnya masuk Question Bank (kategori Listening) di folder tujuan.

    Satu baris `questions` per soal Choukai (idempoten lewat choukai_question_id), memutar rentang klip dari
    audio master yang sama. Unpublish menyembunyikan soal-soal itu dari Question Bank (soft delete)."""
    exam = own_exam(db, user, exam_id)
    if not published:
        if exam.status == "published":
            exam.status = "ready"
            exam.published_at = None
            _recompute_status(exam)
        _withdraw_from_bank(db, exam)
        return exam
    _recompute_status(exam)
    if exam.status not in ("ready", "published"):
        raise _err(409, "choukai_exam_not_ready",
                   "Masih ada soal yang hilang atau perlu ditinjau. Koreksi dulu sebelum publish.")
    if folder_id is not None:
        own_folder(db, user, folder_id)
        exam.question_bank_folder_id = folder_id
    _sync_to_bank(db, user, exam)
    exam.status = "published"
    exam.published_at = exam.published_at or _now()
    db.flush()
    return exam


_ANSWER_ORIGIN = {"verified": AnswerOrigin.USER_VERIFIED, "ai_suggested": AnswerOrigin.AI_SUGGESTED}


def _clip_script(db: Session, exam: ChoukaiExam, start: float, end: float) -> str | None:
    if exam.transcript_id is None:
        return None
    texts = db.scalars(select(TranscriptSegment.text).where(
        TranscriptSegment.transcript_id == exam.transcript_id,
        TranscriptSegment.end_time > start + 1.0, TranscriptSegment.start_time < end)
        .order_by(TranscriptSegment.start_time)).all()
    return "\n".join(t.strip() for t in texts if t and t.strip()) or None


def _sync_to_bank(db: Session, user: User, exam: ChoukaiExam) -> None:
    existing = {q.choukai_question_id: q for q in db.scalars(
        select(Question).where(Question.choukai_question_id.in_(
            select(ChoukaiQuestion.id).where(ChoukaiQuestion.exam_id == exam.id)))).all()}
    synced: list[Question] = []
    for s, cq in _ordered_questions(exam):
        if cq.status == "missing" or cq.audio_start is None or cq.audio_end is None:
            continue
        q = existing.get(cq.id)
        if q is None:
            q = Question(owner_id=user.id, created_by=user.id, category=Category.LISTENING,
                         source_type=SourceType.MANUAL, choukai_question_id=cq.id, difficulty=4)
            db.add(q)
        keyed = cq.correct_option is not None and cq.answer_source in _ANSWER_ORIGIN
        q.question_type = f"choukai_mondai_{s.mondai_number}"
        sub = f" 質問{cq.sub_number}" if cq.sub_number else ""
        q.prompt_ja = f"{exam.title} ・ 問題{s.mondai_number} {cq.question_number}番{sub}"
        q.stem_ja = "\n".join(x.strip() for x in (cq.instruction, cq.question_text) if x and x.strip()) \
            or "音声を聞いて、最もよいものを一つ選んでください。"
        texts = {int(o["position"]): (o.get("text") or "").strip() for o in (cq.options or [])}
        q.passage_ja = _clip_script(db, exam, cq.audio_start, cq.audio_end)   # skrip, dibuka setelah menjawab
        q.audio_asset_id = exam.media_id
        q.audio_start_ms = int(round(cq.audio_start * 1000))
        q.audio_end_ms = max(int(round(cq.audio_end * 1000)), q.audio_start_ms + 1)
        q.folder_id = exam.question_bank_folder_id
        q.answer_origin = _ANSWER_ORIGIN[cq.answer_source] if keyed else AnswerOrigin.UNKNOWN
        q.verification_status = (VerificationStatus.VERIFIED if cq.answer_source == "verified" and keyed
                                 else VerificationStatus.UNVERIFIED)
        q.deleted_at = None
        db.flush()
        # Opsi A..F mengikuti jumlah opsi soal; kunci hanya bila ada (AI_SUGGESTED ditandai, bukan resmi)
        want = {pos: (texts.get(pos) or OPTION_LABELS[pos - 1], keyed and pos == cq.correct_option)
                for pos in range(1, cq.option_count + 1)}
        current = {o.position: o for o in q.options}
        for pos, o in list(current.items()):
            if pos not in want:
                q.options.remove(o)
            else:
                o.is_correct = False
        db.flush()   # lepas kunci lama dulu: indeks unik satu kunci per soal
        for pos, (label, correct) in want.items():
            o = current.get(pos)
            if o is None:
                q.options.append(QuestionOption(position=pos, text_ja=label, is_correct=correct))
            else:
                o.text_ja, o.is_correct = label, correct
        synced.append(q)
    db.flush()
    # Soal Choukai dikelola record Question Bank materi audionya (Resources Studio), tidak ada bank soal lain
    from app.services import question_bank_service as qb
    for q in synced[:1]:
        qb.attach_question(db, user.id, q, "choukai_sync")


def _withdraw_from_bank(db: Session, exam: ChoukaiExam) -> None:
    now = _now()
    for q in db.scalars(select(Question).where(Question.choukai_question_id.in_(
            select(ChoukaiQuestion.id).where(ChoukaiQuestion.exam_id == exam.id)), Question.deleted_at.is_(None))):
        q.deleted_at = now
    db.flush()


def _bank_counts(db: Session, exam_ids: list[uuid.UUID]) -> dict[uuid.UUID, tuple[int, int]]:
    if not exam_ids:
        return {}
    keyed = exists().where(QuestionOption.question_id == Question.id, QuestionOption.is_correct.is_(True))
    rows = db.execute(select(ChoukaiQuestion.exam_id, func.count(), func.count().filter(keyed))
                      .join(Question, Question.choukai_question_id == ChoukaiQuestion.id)
                      .where(ChoukaiQuestion.exam_id.in_(exam_ids), Question.deleted_at.is_(None))
                      .group_by(ChoukaiQuestion.exam_id)).all()
    return {r[0]: (r[1], r[2]) for r in rows}


def delete_exam(db: Session, user: User, exam_id: uuid.UUID) -> None:
    """Hapus struktur saja. File audio dan transkrip di Media Library tidak disentuh. Soal yang sudah masuk
    Question Bank disembunyikan (soft delete) agar riwayat jawaban latihan tetap utuh."""
    exam = own_exam(db, user, exam_id)
    _withdraw_from_bank(db, exam)
    db.delete(exam)
    db.flush()


def list_exams(db: Session, user: User) -> list[ChoukaiExamSummary]:
    exams = db.scalars(select(ChoukaiExam).where(ChoukaiExam.owner_id == user.id)
                       .options(selectinload(ChoukaiExam.sections).selectinload(ChoukaiSection.questions))
                       .order_by(ChoukaiExam.created_at.desc())).all()
    attempts = db.scalars(select(ChoukaiAttempt).where(ChoukaiAttempt.user_id == user.id)
                          .order_by(ChoukaiAttempt.started_at)).all()
    by_exam: dict[uuid.UUID, list[ChoukaiAttempt]] = {}
    for a in attempts:
        by_exam.setdefault(a.exam_id, []).append(a)
    counts = _bank_counts(db, [e.id for e in exams])
    out = [summary_out(e, by_exam.get(e.id, []), counts.get(e.id)) for e in exams]
    _link_materials(db, out)
    return out


def _link_materials(db: Session, items: list) -> None:
    """Tautkan ringkasan materi Choukai ke item Content Studio-nya (sumber kanonik Question Bank)."""
    from app.services import content_access
    uses = content_access.usage(db, media_ids=[x.media_id for x in items])
    for x in items:
        us = sorted(uses.get(x.media_id, []), key=lambda u: u.role != "primary")
        x.material_id = us[0].material_id if us else None
        x.learner_published = x.status in LEARNER_READY and any(
            u.publish_status == content_access.PUBLISHED for u in us)


def _processing(db: Session | None, e: ChoukaiExam, out) -> None:
    if db is None or e.status not in ("processing", "failed"):
        return
    j = db.scalar(select(TranscriptionJob).where(TranscriptionJob.media_id == e.media_id)
                  .order_by(TranscriptionJob.created_at.desc()).limit(1))
    if j is not None:
        out.processing_stage = str(j.status)
        out.processing_progress = j.progress
        out.processing_message = j.error_message or j.stage_message


def summary_out(e: ChoukaiExam, attempts: list[ChoukaiAttempt] | None = None,
                bank: tuple[int, int] | None = None) -> ChoukaiExamSummary:
    out = ChoukaiExamSummary.model_validate(e)
    _processing(object_session(e), e, out)
    out.question_bank_count, out.question_bank_keyed = bank or (0, 0)
    out.review_count = sum(1 for s in e.sections for q in s.questions if q.needs_review or q.status == "missing")
    done = [a for a in attempts or [] if a.mode == "exam" and a.status == "submitted"]
    scored = [a.accuracy for a in done if a.accuracy is not None]
    out.exam_attempts = len(done)
    out.last_exam_accuracy = done[-1].accuracy if done else None
    out.best_exam_accuracy = max(scored) if scored else None
    out.exam_in_progress = any(a.mode == "exam" and a.status == "in_progress" for a in attempts or [])
    out.learning_in_progress = any(a.mode == "learning" and a.status == "in_progress" for a in attempts or [])
    return out


def exam_out(e: ChoukaiExam) -> ChoukaiExamOut:
    out = ChoukaiExamOut.model_validate(e)
    out.review_count = sum(1 for s in e.sections for q in s.questions if q.needs_review or q.status == "missing")
    db = object_session(e)
    _processing(db, e, out)
    if db is not None:
        out.question_bank_count, out.question_bank_keyed = _bank_counts(db, [e.id]).get(e.id, (0, 0))
        _link_materials(db, [out])
    return out


# ------------------------------------------------------------------------------------- mode belajar/ujian

def _ordered_questions(exam: ChoukaiExam) -> list[tuple[ChoukaiSection, ChoukaiQuestion]]:
    return [(s, q) for s in exam.sections for q in s.questions]


def _sections_brief(exam: ChoukaiExam) -> list[dict]:
    return [{"mondai_number": s.mondai_number, "question_count": s.question_count} for s in exam.sections]


def learning_view(db: Session, user: User, exam_id: uuid.UUID) -> LearningViewOut:
    """Learning Mode: klip, transkrip per soal, topik, kunci dan pembahasan (bila ada)."""
    exam = readable_exam(db, user, exam_id)
    if exam.status in ("processing", "failed"):
        raise _err(409, "choukai_processing", "Audio masih ditranskripsi. Soal muncul otomatis setelah selesai.")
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
            id=q.id, mondai_number=s.mondai_number, question_number=q.question_number, sub_number=q.sub_number,
            instruction=q.instruction, form_type=q.form_type, options=q.options or [], key_status=q.key_status,
            audio_start=q.audio_start,
            audio_end=q.audio_end, speech_end=q.speech_end, question_text=q.question_text,
            option_count=q.option_count, correct_option=q.correct_option, answer_source=q.answer_source,
            explanation=q.explanation)
        if q.audio_start is not None and q.audio_end is not None:
            a, b = q.audio_start, q.audio_end
            # segmen yang tumpang tindih dengan klip (Whisper sering memulai segmen di jeda sebelum 「N番」)
            item.segments = [LearningSegmentOut(start_time=g.start_time, end_time=g.end_time, text=g.text)
                             for g in segs if g.end_time > a + 1.0 and g.start_time < b]
            item.topics = [t.title for t in topics if t.start_time < b and t.end_time > a]
        out.append(item)
    return LearningViewOut(exam_id=exam.id, media_id=exam.media_id, title=exam.title, status=exam.status,
                           sections=_sections_brief(exam), questions=out)


def exam_view(db: Session, user: User, exam_id: uuid.UUID) -> ExamViewOut:
    """Exam Mode: dibatasi di server, hanya klip. Butuh struktur lengkap (ready/published)."""
    exam = readable_exam(db, user, exam_id)
    if exam.status not in ("ready", "published"):
        raise _err(409, "choukai_exam_not_ready",
                   "Struktur materi belum lengkap. Tinjau soal yang hilang sebelum memakai Exam Mode.")
    clips = [ExamClipOut(id=q.id, mondai_number=s.mondai_number, question_number=q.question_number,
                         sub_number=q.sub_number, audio_start=q.audio_start, audio_end=q.audio_end,
                         option_count=q.option_count, form_type=q.form_type, instruction=q.instruction,
                         question_text=q.question_text, options=q.options or [])
             for s, q in _ordered_questions(exam) if q.audio_start is not None and q.audio_end is not None]
    limit = _time_limit(exam)
    return ExamViewOut(exam_id=exam.id, media_id=exam.media_id, title=exam.title, total_duration=exam.total_duration,
                       time_limit_seconds=limit, sections=_sections_brief(exam), questions=clips)


def _score(exam: ChoukaiExam, answers: dict[uuid.UUID, int | None]) -> ScoreOut:
    qs, secs = [], {}
    for s, q in _ordered_questions(exam):
        sel = answers.get(q.id)
        if sel is not None and not 1 <= sel <= q.option_count:
            sel = None                        # pilihan di luar jumlah opsi (opsi dikurangi setelah dijawab)
        if sel is None:
            res = "unanswered"
        elif q.correct_option is None or q.answer_source != "verified":
            res = "no_key"                    # kunci belum diverifikasi tidak dipakai menilai
        else:
            res = "correct" if sel == q.correct_option else "wrong"
        qs.append(ScoreQuestionOut(id=q.id, mondai_number=s.mondai_number, question_number=q.question_number,
                                   sub_number=q.sub_number, options=q.options or [],
                                   selected=sel, correct_option=q.correct_option, answer_source=q.answer_source,
                                   result=res, explanation=q.explanation))
        st = secs.setdefault(s.mondai_number, ScoreSectionOut(mondai_number=s.mondai_number, total=0, correct=0,
                                                              answered=0, with_key=0))
        st.total += 1
        st.answered += sel is not None
        st.correct += res == "correct"
        st.with_key += q.correct_option is not None and q.answer_source == "verified"
    with_key = sum(s.with_key for s in secs.values())
    correct = sum(s.correct for s in secs.values())
    return ScoreOut(total=len(qs), answered=sum(s.answered for s in secs.values()), correct=correct,
                    with_key=with_key, accuracy=round(correct / with_key, 4) if with_key else None,
                    sections=list(secs.values()), questions=qs)


# ------------------------------------------------------------------------------- sesi tersimpan (database)

EXAM_GRACE = timedelta(seconds=30)   # toleransi jaringan untuk jawaban terakhir setelah waktu habis


def _time_limit(exam: ChoukaiExam) -> int:
    clips = [q for _, q in _ordered_questions(exam) if q.audio_start is not None and q.audio_end is not None]
    span = (clips[-1].audio_end - clips[0].audio_start) if clips else 0.0
    # Waktu ujian = panjang audio dari soal pertama sampai akhir + 10% cadangan, dibulatkan ke menit
    return max(60, int(((span * 1.1) // 60 + 1) * 60))


def own_attempt(db: Session, user: User, attempt_id: uuid.UUID) -> ChoukaiAttempt:
    a = db.get(ChoukaiAttempt, attempt_id)
    if a is None or a.user_id != user.id:
        raise _err(404, "choukai_attempt_not_found", "Sesi Choukai tidak ditemukan")
    return a


def _responses(db: Session, a: ChoukaiAttempt) -> list[ChoukaiResponse]:
    return list(db.scalars(select(ChoukaiResponse).where(ChoukaiResponse.attempt_id == a.id)))


def _finalize(db: Session, a: ChoukaiAttempt) -> None:
    exam = db.get(ChoukaiExam, a.exam_id)
    rows = _responses(db, a)
    result = _score(exam, {r.question_id: r.selected_option for r in rows})
    by_q = {q.id: q for q in result.questions}
    for r in rows:
        sq = by_q.get(r.question_id)
        r.is_correct = None if sq is None or sq.result in ("unanswered", "no_key") else sq.result == "correct"
    a.status = "submitted"
    a.submitted_at = _now()
    a.total_questions, a.answered = result.total, result.answered
    a.correct, a.with_key, a.accuracy = result.correct, result.with_key, result.accuracy
    a.result = result.model_dump(mode="json")
    db.flush()


def start_attempt(db: Session, user: User, exam_id: uuid.UUID, body: AttemptStart) -> ChoukaiAttempt:
    """Lanjutkan sesi yang sedang berjalan untuk materi + mode ini, atau buat sesi baru."""
    exam = readable_exam(db, user, exam_id)
    if body.mode == "exam" and exam.status not in ("ready", "published"):
        raise _err(409, "choukai_exam_not_ready",
                   "Struktur materi belum lengkap. Tinjau soal yang hilang sebelum memakai Exam Mode.")
    active = db.scalar(select(ChoukaiAttempt).where(
        ChoukaiAttempt.user_id == user.id, ChoukaiAttempt.exam_id == exam.id, ChoukaiAttempt.mode == body.mode,
        ChoukaiAttempt.status == "in_progress").with_for_update())
    if active is not None and active.deadline_at is not None and _now() > active.deadline_at + EXAM_GRACE:
        _finalize(db, active)             # waktu habis saat user pergi: nilai yang sudah tersimpan
        active = None
    if active is not None and not body.restart:
        return active
    if active is not None:
        _finalize(db, active)
    now = _now()
    a = ChoukaiAttempt(user_id=user.id, exam_id=exam.id, mode=body.mode, status="in_progress", started_at=now,
                       total_questions=sum(1 for _ in _ordered_questions(exam)), answered=0,
                       deadline_at=now + timedelta(seconds=_time_limit(exam)) if body.mode == "exam" else None)
    db.add(a)
    db.flush()
    return a


def patch_attempt(db: Session, user: User, attempt_id: uuid.UUID, body: AttemptPatch) -> ChoukaiAttempt:
    """Simpan otomatis: jawaban, tanda, dan posisi soal. Ditolak setelah submit atau waktu habis."""
    a = own_attempt(db, user, attempt_id)
    if a.status != "in_progress":
        raise _err(409, "choukai_attempt_submitted", "Sesi ini sudah dikumpulkan")
    if a.deadline_at is not None and _now() > a.deadline_at + EXAM_GRACE:
        _finalize(db, a)
        raise _err(409, "choukai_time_up", "Waktu ujian habis. Jawaban yang sudah tersimpan telah dinilai.")
    exam = db.get(ChoukaiExam, a.exam_id)
    qmap = {q.id: q for _, q in _ordered_questions(exam)}
    if body.current_question_id is not None:
        if body.current_question_id not in qmap:
            raise _err(422, "invalid_question", "Soal tidak termasuk materi ini")
        a.current_question_id = body.current_question_id
    existing = {r.question_id: r for r in _responses(db, a)}
    for item in body.responses:
        q = qmap.get(item.question_id)
        if q is None:
            raise _err(422, "invalid_question", "Soal tidak termasuk materi ini")
        data = item.model_dump(exclude_unset=True)
        sel = data.get("selected_option")
        if sel is not None and not 1 <= sel <= q.option_count:
            raise _err(422, "invalid_answer", f"Pilihan untuk soal {q.question_number} tidak sah")
        r = existing.get(q.id)
        if r is None:
            r = ChoukaiResponse(attempt_id=a.id, question_id=q.id, is_marked=False)
            db.add(r)
            existing[q.id] = r
        if "selected_option" in data:
            r.selected_option = sel
            r.answered_at = _now() if sel is not None else None
        if data.get("is_marked") is not None:
            r.is_marked = data["is_marked"]
    db.flush()
    a.answered = sum(1 for r in existing.values() if r.selected_option is not None)
    db.flush()
    return a


def submit_attempt(db: Session, user: User, attempt_id: uuid.UUID) -> ChoukaiAttempt:
    a = own_attempt(db, user, attempt_id)
    if a.status == "in_progress":
        _finalize(db, a)
    return a


def attempt_out(db: Session, a: ChoukaiAttempt) -> AttemptOut:
    out = AttemptOut.model_validate(a)
    out.responses = [AttemptResponseOut(question_id=r.question_id, selected_option=r.selected_option,
                                        is_marked=r.is_marked) for r in _responses(db, a)]
    out.server_now = _now()
    out.result = ScoreOut.model_validate(a.result) if a.status == "submitted" and a.result else None
    return out


def list_attempts(db: Session, user: User, exam_id: uuid.UUID) -> list[ChoukaiAttempt]:
    readable_exam(db, user, exam_id)
    return list(db.scalars(select(ChoukaiAttempt).where(
        ChoukaiAttempt.user_id == user.id, ChoukaiAttempt.exam_id == exam_id, ChoukaiAttempt.status == "submitted")
        .order_by(ChoukaiAttempt.submitted_at.desc()).limit(20)))


# ----------------------------------------------------------------- Listening Studio (learner, baca-saja)
#
# Alur kanonik: Content Studio (import + transkripsi + deteksi Mondai/soal + review admin) -> Save ke Question Bank
# -> admin Transfer to Learning Material (= publish) -> paket muncul di Listening Studio. Learner hanya membaca paket
# yang materi Content Studio-nya sudah published DAN struktur soalnya lengkap. Tidak ada endpoint learner yang bisa
# membuat, memproses, atau mengubah materi.

LEARNER_READY = ("ready", "published")


def _published_usage(db: Session, media_ids: list[uuid.UUID]) -> dict[uuid.UUID, uuid.UUID]:
    """media_id -> id materi Content Studio published yang memakai audio itu (sumber utama didahulukan)."""
    from app.services import content_access
    out: dict[uuid.UUID, uuid.UUID] = {}
    for mid, uses in content_access.usage(db, media_ids=media_ids).items():
        pub = [u for u in uses if u.publish_status == content_access.PUBLISHED]
        pub.sort(key=lambda u: u.role != "primary")
        if pub:
            out[mid] = pub[0].material_id
    return out


def learner_visible(db: Session, exam: ChoukaiExam) -> bool:
    return exam.status in LEARNER_READY and bool(_published_usage(db, [exam.media_id]))


def readable_exam(db: Session, user: User, exam_id: uuid.UUID) -> ChoukaiExam:
    """Akses Learning/Exam Mode: pemilik (admin, untuk pratinjau) atau paket yang sudah dipublish ke learner."""
    e = db.get(ChoukaiExam, exam_id)
    if e is None or (e.owner_id != user.id and not learner_visible(db, e)):
        raise _err(404, "choukai_exam_not_found", "Materi Choukai tidak ditemukan")
    return e


def _catalog_items(db: Session, user: User, exams: list[ChoukaiExam]) -> list:
    from app.models.learning_material import LearningMaterial
    from app.models.question_bank import QuestionBankRecord
    from app.schemas.choukai import ChoukaiCatalogItem
    pub = _published_usage(db, [e.media_id for e in exams])
    exams = [e for e in exams if e.media_id in pub]
    if not exams:
        return []
    mats = {m.id: m for m in db.scalars(select(LearningMaterial).where(LearningMaterial.id.in_(set(pub.values()))))}
    recs = {r.material_id: r for r in db.scalars(select(QuestionBankRecord).where(
        QuestionBankRecord.material_id.in_(list(mats))))}
    tpls = {t.id: t for t in db.scalars(select(ChoukaiTemplate).where(
        ChoukaiTemplate.id.in_({e.template_id for e in exams})))}
    by_exam: dict[uuid.UUID, list[ChoukaiAttempt]] = {}
    for a in db.scalars(select(ChoukaiAttempt).where(ChoukaiAttempt.user_id == user.id,
                                                     ChoukaiAttempt.exam_id.in_([e.id for e in exams]))
                        .order_by(ChoukaiAttempt.started_at)):
        by_exam.setdefault(a.exam_id, []).append(a)
    out = []
    for e in exams:
        m = mats.get(pub[e.media_id])
        if m is None:
            continue
        tpl = tpls.get(e.template_id)
        rec = recs.get(m.id)
        qs = [q for _, q in _ordered_questions(e) if q.audio_start is not None and q.audio_end is not None]
        atts = by_exam.get(e.id, [])
        done = [a for a in atts if a.mode == "exam" and a.status == "submitted"]
        scored = [a.accuracy for a in done if a.accuracy is not None]
        out.append(ChoukaiCatalogItem(
            id=e.id, material_id=m.id, question_bank_record_id=rec.id if rec else None,
            question_bank_version=rec.version if rec else None, media_id=e.media_id,
            title=(m.title or e.title)[:160], description=m.description, jlpt_level=m.jlpt_level or e.jlpt_level,
            source_label=m.source_note or (tpl.title if tpl else None), source_year=tpl.source_year if tpl else None,
            total_duration=e.total_duration, mondai_count=len(e.sections), question_count=len(qs),
            keyed_count=sum(1 for q in qs if q.correct_option is not None and q.answer_source == "verified"),
            published_at=m.published_at, exam_attempts=len(done),
            last_exam_accuracy=done[-1].accuracy if done else None, best_exam_accuracy=max(scored) if scored else None,
            exam_in_progress=any(a.mode == "exam" and a.status == "in_progress" for a in atts),
            learning_in_progress=any(a.mode == "learning" and a.status == "in_progress" for a in atts)))
    return out


def catalog(db: Session, user: User, level: int | None = None, q: str | None = None):
    """Daftar paket listening yang sudah dipublish (semua learner). Hanya metadata + jumlah, tanpa kunci/transkrip."""
    from app.schemas.choukai import ChoukaiCatalogOut
    exams = list(db.scalars(select(ChoukaiExam).where(ChoukaiExam.status.in_(LEARNER_READY))
                            .options(selectinload(ChoukaiExam.sections).selectinload(ChoukaiSection.questions))))
    items = _catalog_items(db, user, exams)
    levels: dict[str, int] = {}
    for it in items:
        if it.jlpt_level:
            levels[str(it.jlpt_level)] = levels.get(str(it.jlpt_level), 0) + 1
    needle = (q or "").strip().lower()
    if level:
        items = [it for it in items if it.jlpt_level == level]
    if needle:
        items = [it for it in items if needle in it.title.lower() or needle in (it.source_label or "").lower()
                 or needle in (it.description or "").lower()]
    items.sort(key=lambda it: (it.jlpt_level or 9, -(it.source_year or 0), it.title.lower()))
    return ChoukaiCatalogOut(items=items, total=len(items), levels=levels)


def workspace(db: Session, user: User, exam_id: uuid.UUID):
    """Isi workspace satu paket: navigasi Mondai/soal (rentang klip pada audio asli). Tanpa kunci atau transkrip."""
    from app.schemas.choukai import CatalogMondaiOut, CatalogQuestionOut, ChoukaiWorkspaceOut
    e = db.get(ChoukaiExam, exam_id)
    items = _catalog_items(db, user, [e]) if e is not None and e.status in LEARNER_READY else []
    if not items:
        raise _err(404, "choukai_exam_not_found", "Materi Choukai tidak ditemukan")
    instruction = next((q.instruction.strip() for _, q in _ordered_questions(e) if q.instruction and q.instruction.strip()),
                       None)
    mondai = [CatalogMondaiOut(
        mondai_number=s.mondai_number, question_count=s.question_count, start_time=s.start_time,
        questions=[CatalogQuestionOut(id=q.id, question_number=q.question_number, sub_number=q.sub_number,
                                      audio_start=q.audio_start, audio_end=q.audio_end) for q in s.questions])
        for s in e.sections]
    return ChoukaiWorkspaceOut(material=items[0], instruction=instruction, mondai=mondai)


# ----------------------------------------------------------------- Content Studio (admin): struktur per item

def exam_for_material(db: Session, m) -> ChoukaiExam | None:
    from app.models.learning_material import LearningMaterialAsset
    ids = [m.media_asset_id] if m.media_asset_id else []
    ids += list(db.scalars(select(LearningMaterialAsset.media_asset_id).where(
        LearningMaterialAsset.material_id == m.id, LearningMaterialAsset.media_asset_id.is_not(None))))
    if not ids:
        return None
    return db.scalar(select(ChoukaiExam).where(ChoukaiExam.media_id.in_(ids)).order_by(ChoukaiExam.created_at).limit(1))


def studio_summary(db: Session, e: ChoukaiExam):
    from app.schemas.choukai import StudioChoukaiOut
    out = exam_out(e)
    tpl = db.get(ChoukaiTemplate, e.template_id)
    return StudioChoukaiOut(
        exam_id=e.id, media_id=e.media_id, status=e.status, total_questions=e.total_questions,
        detected_questions=e.detected_questions, review_count=out.review_count,
        question_bank_count=out.question_bank_count, question_bank_keyed=out.question_bank_keyed,
        template_title=tpl.title if tpl else None, processing_stage=out.processing_stage,
        processing_progress=out.processing_progress, processing_message=out.processing_message)


def gate_check(db: Session, m):
    """Syarat Save/Publish untuk audio choukai: struktur Mondai + soal lengkap dan tertaut ke rentang audio asli."""
    from app.schemas.content_studio import GateCheck
    e = exam_for_material(db, m)
    if e is None:
        return None
    if e.status in ("processing", "failed"):
        msg = ("Choukai: transcription of the audio failed. Retry it, then the Mondai and questions are detected "
               "automatically." if e.status == "failed"
               else "Choukai: the audio is still being transcribed. Mondai and questions are detected automatically "
                    "when it finishes.")
        return GateCheck(id="choukai", ok=False, blocking=True, message=msg)
    review = sum(1 for s in e.sections for q in s.questions if q.needs_review or q.status == "missing")
    if e.status == "needs_review":
        return GateCheck(id="choukai", ok=False, blocking=True,
                         message=f"Choukai: {review} question(s) have a missing or uncertain audio range. Review them "
                                 "in the Choukai editor before saving.")
    n = sum(1 for _, q in _ordered_questions(e) if q.audio_start is not None)
    return GateCheck(id="choukai", ok=True, blocking=True,
                     message=f"Choukai structure is complete: {len(e.sections)} Mondai, {n} question(s), each linked "
                             "to a time range of the single original audio.")


def create_for_material(db: Session, admin: User, m, template_id: uuid.UUID | None, title: str | None) -> ChoukaiExam:
    """Siapkan struktur Choukai untuk audio item Content Studio (idempotent: struktur yang ada dikembalikan)."""
    from app.services import learning_material_service as lms
    e = exam_for_material(db, m)
    if e is not None:
        return e
    audio = next((f for f in lms.package_files(db, m) if f.source == "media" and f.file_type in ("audio", "video")
                  and (f.role == "primary" or f.role in ("primary_audio", "video_source"))), None)
    if audio is None:
        raise _err(422, "not_audio", "This content has no audio file. Attach the full listening audio first.")
    e = create_exam(db, admin, ChoukaiExamCreate(media_id=audio.file_id, template_id=template_id,
                                                 title=(title or m.title or None)))
    if m.jlpt_level:
        e.jlpt_level = m.jlpt_level
    db.flush()
    return e
