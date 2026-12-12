"""Practice Center dan Mock Examination: satu mesin sesi untuk semua mode.

- Mode dengan umpan balik langsung (learning, review, random, bookmark): kunci dan penjelasan tampil
  setelah soal dijawab, jawaban terkunci, SRS diperbarui saat menjawab.
- Mode ujian (exam, mock): jawaban boleh diganti sampai submit, kunci baru tampil setelah submit,
  waktu dijaga server.
- Hanya soal dengan kunci jawaban yang bisa dinilai. Kunci saran AI (belum diverifikasi) hanya ikut bila
  user memilihnya secara sadar, dan hasilnya diberi catatan.
"""
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import and_, delete, exists, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.models import (
    MediaAsset,
    Bookmark, ExamSession, ExamSessionQuestion, LearningProgress, Question, QuestionExplanation, QuestionOption, Tag,
    User, UserAnswer,
)
from app.models.content import question_grammar, question_tags
from app.models.enums import (
    AnswerOrigin, Category, ExamKind, ExamStatus, ExplanationKind, LearningItemType, PracticeMode, VerificationStatus,
)
from app.schemas.practice import (
    AvailabilityOut, ItemAnswer, MockCreate, OptionPublic, PracticeCreate, SessionBrief, SessionFilters, SessionItem,
    SessionOut,
)
from app.services import audit, srs
from app.services.question_service import visible_clause

INSTANT = {PracticeMode.LEARNING, PracticeMode.REVIEW, PracticeMode.RANDOM, PracticeMode.BOOKMARK}
GRACE_S = 20
SECTION = {Category.KANJI: "言語知識", Category.VOCABULARY: "言語知識", Category.GRAMMAR: "言語知識",
           Category.READING: "読解", Category.LISTENING: "聴解"}
CATEGORY_ORDER = [Category.KANJI, Category.VOCABULARY, Category.GRAMMAR, Category.READING]
# Komposisi mock: perkiraan proporsi bagian 言語知識・読解 JLPT N1, bukan salinan jumlah soal resmi.
MOCK_FORMATS = {
    "mini": {"title": "Mock mini", "minutes": 40, "counts": {Category.KANJI: 4, Category.VOCABULARY: 8, Category.GRAMMAR: 9, Category.READING: 9}},
    "half": {"title": "Mock setengah", "minutes": 75, "counts": {Category.KANJI: 6, Category.VOCABULARY: 13, Category.GRAMMAR: 15, Category.READING: 16}},
    "full": {"title": "Mock penuh 言語知識・読解", "minutes": 110, "counts": {Category.KANJI: 8, Category.VOCABULARY: 18, Category.GRAMMAR: 21, Category.READING: 23}},
}
MODE_TITLE = {"learning": "Latihan belajar", "exam": "Latihan mode ujian", "review": "Review soal lemah",
              "random": "Latihan acak", "bookmark": "Latihan bookmark"}
MIN_MOCK = 10


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


# ------------------------------------------------------------------ pemilihan soal

def _gradable(user: User, include_unverified: bool):
    origins = [AnswerOrigin.SOURCE_DOCUMENT, AnswerOrigin.USER_VERIFIED]
    if include_unverified:
        origins.append(AnswerOrigin.AI_SUGGESTED)
    return and_(
        visible_clause(user.id),
        # Soal 聴解 hanya bisa dikerjakan bila audionya sudah ditempel dari Media Library
        or_(Question.category != Category.LISTENING, Question.audio_asset_id.is_not(None)),
        Question.verification_status != VerificationStatus.REJECTED,
        Question.answer_origin.in_(origins),
        exists().where(QuestionOption.question_id == Question.id, QuestionOption.is_correct.is_(True)),
    )


def _last_wrong(user: User):
    last = (select(UserAnswer.is_correct).where(UserAnswer.user_id == user.id, UserAnswer.question_id == Question.id)
            .order_by(UserAnswer.answered_at.desc()).limit(1).scalar_subquery())
    return last.is_(False)


def _due(user: User, now: datetime):
    return exists().where(LearningProgress.user_id == user.id, LearningProgress.item_type == LearningItemType.QUESTION,
                          LearningProgress.item_id == Question.id, LearningProgress.due_at <= now)


def _filtered(user: User, f: SessionFilters):
    stmt = select(Question.id).where(_gradable(user, f.include_unverified_keys))
    if f.categories:
        stmt = stmt.where(Question.category.in_(f.categories))
    if f.grammar_id:
        stmt = stmt.where(exists().where(question_grammar.c.question_id == Question.id,
                                         question_grammar.c.grammar_id == f.grammar_id))
    if f.difficulty:
        stmt = stmt.where(Question.difficulty.in_(f.difficulty))
    if f.source_document_id:
        stmt = stmt.where(Question.source_document_id == f.source_document_id)
    if f.tag:
        stmt = stmt.where(exists().where(question_tags.c.question_id == Question.id, question_tags.c.tag_id == Tag.id,
                                         Tag.owner_id == user.id, func.lower(Tag.name) == f.tag.strip().lower()))
    return stmt


def availability(db: Session, user: User, include_unverified: bool) -> AvailabilityOut:
    now = datetime.now(UTC)
    base = _gradable(user, include_unverified)
    by_cat = dict(db.execute(select(Question.category, func.count()).where(base).group_by(Question.category)).all())
    count = lambda *w: db.scalar(select(func.count()).select_from(Question).where(base, *w)) or 0  # noqa: E731
    unverified = db.scalar(select(func.count()).select_from(Question).where(
        _gradable(user, True), Question.answer_origin == AnswerOrigin.AI_SUGGESTED)) or 0
    return AvailabilityOut(
        total=sum(by_cat.values()), by_category={str(k): v for k, v in by_cat.items()},
        due=count(_due(user, now)), wrong=count(_last_wrong(user)),
        bookmarked=count(exists().where(Bookmark.question_id == Question.id, Bookmark.user_id == user.id)),
        unverified_keys=unverified,
    )


def create_practice(db: Session, user: User, data: PracticeCreate) -> ExamSession:
    stmt = _filtered(user, data.filters)
    now = datetime.now(UTC)
    if data.mode == "review":
        stmt = stmt.where(_due(user, now) | _last_wrong(user))
    elif data.mode == "bookmark":
        stmt = stmt.where(exists().where(Bookmark.question_id == Question.id, Bookmark.user_id == user.id))
    ids = list(db.scalars(stmt.order_by(func.random()).limit(data.count)))
    if not ids:
        msg = {"review": "Belum ada soal yang perlu direview. Kerjakan latihan dulu.",
               "bookmark": "Belum ada soal bookmark dengan kunci jawaban."}.get(
            data.mode, "Tidak ada soal yang cocok dengan filter dan punya kunci jawaban.")
        raise _err(422, "no_questions", msg)
    mode = PracticeMode(data.mode)
    s = ExamSession(user_id=user.id, kind=ExamKind.PRACTICE, mode=mode, status=ExamStatus.IN_PROGRESS,
                    config={"filters": data.filters.model_dump(mode="json"), "requested": data.count,
                            "title": MODE_TITLE[data.mode]},
                    time_limit_seconds=data.time_limit_minutes * 60 if data.time_limit_minutes else None,
                    total_questions=len(ids))
    return _store(db, user, s, ids)


def create_mock(db: Session, user: User, data: MockCreate) -> ExamSession:
    fmt = MOCK_FORMATS[data.format]
    base = _gradable(user, data.include_unverified_keys)
    ids: list[uuid.UUID] = []
    shortage = {}
    for cat in CATEGORY_ORDER:
        want = fmt["counts"][cat]
        got = list(db.scalars(select(Question.id).where(base, Question.category == cat).order_by(func.random()).limit(want)))
        ids += got
        if len(got) < want:
            shortage[cat.value] = {"wanted": want, "got": len(got)}
    if len(ids) < MIN_MOCK:
        raise _err(422, "not_enough_questions", f"Mock exam butuh minimal {MIN_MOCK} soal berkunci di bank soal. "
                                                f"Saat ini tersedia {len(ids)}. Import atau buat soal dulu.")
    total_wanted = sum(fmt["counts"].values())
    # Waktu disesuaikan proporsional bila soal kurang, supaya tekanan waktunya tetap realistis
    minutes = max(5, round(fmt["minutes"] * len(ids) / total_wanted))
    s = ExamSession(user_id=user.id, kind=ExamKind.MOCK_LANGUAGE if data.format != "full" else ExamKind.MOCK_FULL,
                    mode=PracticeMode.MOCK, status=ExamStatus.IN_PROGRESS,
                    config={"format": data.format, "title": fmt["title"], "shortage": shortage,
                            "include_unverified_keys": data.include_unverified_keys},
                    time_limit_seconds=minutes * 60, total_questions=len(ids))
    return _store(db, user, s, ids)


def _store(db: Session, user: User, s: ExamSession, ids: list[uuid.UUID]) -> ExamSession:
    db.add(s)
    db.flush()
    cats = dict(db.execute(select(Question.id, Question.category).where(Question.id.in_(ids))).all())
    if s.mode == PracticeMode.MOCK:
        ids = sorted(ids, key=lambda i: CATEGORY_ORDER.index(cats[i]))
    for pos, qid in enumerate(ids, 1):
        db.add(ExamSessionQuestion(session_id=s.id, question_id=qid, position=pos, section=SECTION[cats[qid]]))
    db.flush()
    audit.record(db, "practice.started", user.id, "exam_session", str(s.id), meta={"mode": s.mode.value, "n": len(ids)})
    return s


# ------------------------------------------------------------------ sesi

def own(db: Session, user: User, sid: uuid.UUID) -> ExamSession:
    s = db.get(ExamSession, sid)
    if s is None or s.user_id != user.id:
        raise _err(404, "not_found", "Sesi latihan tidak ditemukan")
    return s


def _deadline(s: ExamSession) -> datetime | None:
    return s.started_at + timedelta(seconds=s.time_limit_seconds) if s.time_limit_seconds else None


def expire_if_needed(db: Session, user: User, s: ExamSession) -> bool:
    dl = _deadline(s)
    if s.status == ExamStatus.IN_PROGRESS and dl and datetime.now(UTC) > dl + timedelta(seconds=GRACE_S):
        submit(db, user, s, expired=True)
        return True
    return False


def _answers(db: Session, s: ExamSession) -> dict[uuid.UUID, UserAnswer]:
    rows = db.scalars(select(UserAnswer).where(UserAnswer.exam_session_id == s.id).order_by(UserAnswer.answered_at))
    return {a.question_id: a for a in rows}


def answer(db: Session, user: User, s: ExamSession, qid: uuid.UUID, option_id: uuid.UUID | None,
           time_ms: int | None) -> None:
    if expire_if_needed(db, user, s):
        db.commit()
        raise _err(409, "session_expired", "Waktu habis. Sesi sudah dikumpulkan otomatis.")
    if s.status != ExamStatus.IN_PROGRESS:
        raise _err(409, "session_closed", "Sesi ini sudah selesai")
    item = db.scalar(select(ExamSessionQuestion).where(ExamSessionQuestion.session_id == s.id,
                                                       ExamSessionQuestion.question_id == qid))
    if item is None:
        raise _err(404, "not_in_session", "Soal tidak ada di sesi ini")
    q = db.scalar(select(Question).where(Question.id == qid).options(selectinload(Question.options)))
    opt = next((o for o in q.options if o.id == option_id), None) if option_id else None
    if option_id and opt is None:
        raise _err(422, "bad_option", "Pilihan tidak valid")
    existing = db.scalar(select(UserAnswer).where(UserAnswer.exam_session_id == s.id, UserAnswer.question_id == qid))
    if s.mode in INSTANT:
        if existing is not None:
            raise _err(409, "already_answered", "Soal ini sudah dijawab")
        if opt is None:
            raise _err(422, "bad_option", "Pilih salah satu jawaban")
        db.add(UserAnswer(user_id=user.id, question_id=qid, exam_session_id=s.id, selected_option_id=opt.id,
                          is_correct=opt.is_correct, time_spent_ms=time_ms, mode=s.mode))
        srs.record(db, user.id, qid, opt.is_correct, time_ms)
    else:
        if existing is not None:
            total_ms = (existing.time_spent_ms or 0) + (time_ms or 0)
            db.execute(delete(UserAnswer).where(UserAnswer.id == existing.id))
        else:
            total_ms = time_ms
        if opt is not None:
            db.add(UserAnswer(user_id=user.id, question_id=qid, exam_session_id=s.id, selected_option_id=opt.id,
                              is_correct=opt.is_correct, time_spent_ms=total_ms, mode=s.mode))
    db.flush()
    if s.mode in INSTANT and len(_answers(db, s)) >= s.total_questions:
        submit(db, user, s)


def mark(db: Session, s: ExamSession, qid: uuid.UUID, marked: bool) -> None:
    item = db.scalar(select(ExamSessionQuestion).where(ExamSessionQuestion.session_id == s.id,
                                                       ExamSessionQuestion.question_id == qid))
    if item is None:
        raise _err(404, "not_in_session", "Soal tidak ada di sesi ini")
    item.marked_for_review = marked


def _breakdown(db: Session, s: ExamSession, answers: dict[uuid.UUID, UserAnswer]) -> list[dict]:
    rows = db.execute(select(ExamSessionQuestion.question_id, ExamSessionQuestion.section, Question.category)
                      .join(Question, Question.id == ExamSessionQuestion.question_id)
                      .where(ExamSessionQuestion.session_id == s.id)).all()
    agg: dict[str, dict] = {}
    for qid, section, cat in rows:
        a = agg.setdefault(cat.value, {"category": cat.value, "section": section, "total": 0, "correct": 0, "answered": 0})
        a["total"] += 1
        if qid in answers:
            a["answered"] += 1
            a["correct"] += int(answers[qid].is_correct)
    order = [c.value for c in CATEGORY_ORDER]
    return sorted(agg.values(), key=lambda x: order.index(x["category"]) if x["category"] in order else 99)


def submit(db: Session, user: User, s: ExamSession, *, expired: bool = False) -> ExamSession:
    if s.status != ExamStatus.IN_PROGRESS:
        return s
    answers = _answers(db, s)
    now = datetime.now(UTC)
    if s.mode not in INSTANT:
        for a in answers.values():  # SRS untuk mode ujian dihitung saat dikumpulkan
            srs.record(db, user.id, a.question_id, a.is_correct, a.time_spent_ms, now)
    s.correct_count = sum(1 for a in answers.values() if a.is_correct)
    s.submitted_at = now
    s.status = ExamStatus.EXPIRED if expired else ExamStatus.SUBMITTED
    if s.mode == PracticeMode.MOCK:
        s.estimated_result = _estimate(_breakdown(db, s, answers))
    audit.record(db, "practice.submitted", user.id, "exam_session", str(s.id),
                 meta={"correct": s.correct_count, "total": s.total_questions, "expired": expired})
    db.flush()
    return s


def _estimate(breakdown: list[dict]) -> dict:
    """Estimasi kasar skala 0-60 per bagian dari persentase benar.

    JLPT resmi memakai skor skala hasil equating, bukan persentase mentah, jadi angka ini hanya gambaran.
    Batas lulus resmi N1: total 100/180 dan minimal 19 di setiap bagian (jlpt.jp). Bagian 聴解 tidak diujikan
    di aplikasi ini, sehingga kelulusan tidak bisa ditentukan."""
    sections: dict[str, dict] = {}
    for b in breakdown:
        sec = sections.setdefault(b["section"], {"section": b["section"], "total": 0, "correct": 0})
        sec["total"] += b["total"]
        sec["correct"] += b["correct"]
    out = []
    for sec in sections.values():
        pct = sec["correct"] / sec["total"] if sec["total"] else 0
        out.append({**sec, "scaled_estimate": round(pct * 60), "meets_sectional_19": round(pct * 60) >= 19})
    return {"sections": out, "max_per_section": 60, "official_pass_total": 100, "official_sectional_min": 19,
            "listening_tested": False,
            "disclaimer": "Estimasi dari persentase benar, bukan skor resmi JLPT. Skor resmi memakai skala hasil "
                          "equating dan bagian 聴解 tidak diujikan di sini."}


def abandon(db: Session, s: ExamSession) -> None:
    if s.status == ExamStatus.IN_PROGRESS:
        s.status = ExamStatus.ABANDONED
        s.submitted_at = datetime.now(UTC)


# ------------------------------------------------------------------ output

def _title(s: ExamSession) -> str:
    return (s.config or {}).get("title") or ("Mock exam" if s.mode == PracticeMode.MOCK else "Latihan")


def brief(s: ExamSession, answered: int) -> SessionBrief:
    return SessionBrief(id=s.id, kind=s.kind.value, mode=s.mode.value, status=s.status.value, started_at=s.started_at,
                        submitted_at=s.submitted_at, time_limit_seconds=s.time_limit_seconds,
                        total_questions=s.total_questions, answered=answered,
                        correct_count=s.correct_count if s.status != ExamStatus.IN_PROGRESS or s.mode in INSTANT else None,
                        title=_title(s), estimated_result=s.estimated_result)


def list_sessions(db: Session, user: User, limit: int = 30) -> list[SessionBrief]:
    sessions = list(db.scalars(select(ExamSession).where(ExamSession.user_id == user.id)
                               .order_by(ExamSession.started_at.desc()).limit(limit)))
    counts = dict(db.execute(select(UserAnswer.exam_session_id, func.count()).where(
        UserAnswer.exam_session_id.in_([s.id for s in sessions])).group_by(UserAnswer.exam_session_id)).all()) if sessions else {}
    out = []
    for s in sessions:
        if s.status == ExamStatus.IN_PROGRESS and s.mode in INSTANT:
            s.correct_count = None
        out.append(brief(s, counts.get(s.id, 0)))
    return out


def session_out(db: Session, user: User, s: ExamSession) -> SessionOut:
    items = list(db.scalars(select(ExamSessionQuestion).where(ExamSessionQuestion.session_id == s.id)
                            .order_by(ExamSessionQuestion.position)))
    qids = [i.question_id for i in items]
    qs = {q.id: q for q in db.scalars(select(Question).where(Question.id.in_(qids)).options(selectinload(Question.options)))}
    expl = db.scalars(select(QuestionExplanation).where(QuestionExplanation.question_id.in_(qids), QuestionExplanation.kind.in_(
        [ExplanationKind.FURIGANA, ExplanationKind.CORRECT_ANSWER, ExplanationKind.TRANSLATION_ID])))
    furi: dict[uuid.UUID, dict] = {}
    texts: dict[tuple[uuid.UUID, ExplanationKind], str] = {}
    for e in expl:
        if e.kind == ExplanationKind.FURIGANA and e.language == "ja":
            furi[e.question_id] = e.content
        elif e.language == "id" and isinstance(e.content.get("text"), str):
            texts[(e.question_id, e.kind)] = e.content["text"]
    audio_ids = [q.audio_asset_id for q in qs.values() if q.audio_asset_id]
    transcripts = dict(db.execute(select(MediaAsset.id, MediaAsset.transcript_ja).where(MediaAsset.id.in_(audio_ids))).all()) if audio_ids else {}
    answers = _answers(db, s)
    closed = s.status != ExamStatus.IN_PROGRESS
    out_items = []
    correct_so_far = 0
    for it in items:
        q = qs[it.question_id]
        a = answers.get(q.id)
        revealed = closed or (s.mode in INSTANT and a is not None)
        correct_opt = next((o.id for o in q.options if o.is_correct), None)
        ans = None
        if a is not None or closed:
            ans = ItemAnswer(selected_option_id=a.selected_option_id if a else None,
                             is_correct=(a.is_correct if a else False) if revealed else None,
                             correct_option_id=correct_opt if revealed else None)
        if a is not None and a.is_correct:
            correct_so_far += 1
        out_items.append(SessionItem(
            position=it.position, question_id=q.id, code=q.code, section=it.section, marked=it.marked_for_review,
            category=q.category, question_type=q.question_type, prompt_ja=q.prompt_ja, passage_ja=q.passage_ja,
            stem_ja=q.stem_ja, target_text=q.target_text,
            options=[OptionPublic(id=o.id, position=o.position, text_ja=o.text_ja) for o in sorted(q.options, key=lambda o: o.position)],
            furigana=furi.get(q.id), answer=ans, revealed=revealed,
            answer_origin=q.answer_origin if revealed else None,
            explanation=texts.get((q.id, ExplanationKind.CORRECT_ANSWER)) if revealed else None,
            translation_id=texts.get((q.id, ExplanationKind.TRANSLATION_ID)) if revealed else None,
            audio_asset_id=q.audio_asset_id, image_asset_id=q.image_asset_id,
            transcript_ja=transcripts.get(q.audio_asset_id) if revealed and q.audio_asset_id else None,
        ))
    dl = _deadline(s)
    remaining = max(0, int((dl - datetime.now(UTC)).total_seconds())) if dl and not closed else None
    b = brief(s, len(answers))
    if s.mode in INSTANT and not closed:
        b.correct_count = correct_so_far
    return SessionOut(**b.model_dump(), instant_feedback=s.mode in INSTANT, remaining_seconds=remaining,
                      config=s.config or {}, items=out_items,
                      breakdown=_breakdown(db, s, answers) if closed else None)
