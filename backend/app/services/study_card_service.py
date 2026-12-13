"""Buku kosakata dan kanji pribadi (study_cards) dengan jadwal review SM-2.

Kartu bisa berasal dari pembahasan AI (origin ai_generated, wajib dicek user) atau diketik sendiri
(origin user). Menyimpan istilah yang sama dua kali memperbarui kartu lama, bukan membuat duplikat.
"""
import uuid
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.models import CollectionContext, LearningProgress, StudyCard, User, Vocabulary
from app.models.enums import CollectionSource, ContentOrigin, LearningItemType, StudyCardKind
from app.schemas.study_cards import CardIn, CardOut, CardPatch, CardSrs
from app.services import kanji_ref, question_service, srs

GRADE_Q = {"again": 1, "hard": 3, "good": 4, "easy": 5}
ITEM_TYPE = {StudyCardKind.VOCABULARY: LearningItemType.VOCABULARY, StudyCardKind.KANJI: LearningItemType.KANJI}


def _not_found() -> HTTPException:
    return HTTPException(404, detail={"code": "card_not_found", "message": "Kartu tidak ditemukan."})


FAVORITE_SOURCES = (CollectionSource.QUESTION_BANK, CollectionSource.PRACTICE)


def favorite_clause():
    """Favorit = kata/kanji yang disimpan dari Question Bank atau saat latihan soal."""
    ctx = select(CollectionContext.card_id).where(CollectionContext.source_module.in_(FAVORITE_SOURCES))
    return or_(StudyCard.source_question_id.is_not(None), StudyCard.id.in_(ctx))


def effective_level(card: StudyCard) -> tuple[int | None, bool]:
    """Level JLPT kartu: isian user/dataset bila ada, kalau kanji tanpa level pakai perkiraan referensi.
    Return (level, perkiraan_referensi)."""
    if card.jlpt_level:
        return card.jlpt_level, False
    if card.kind == StudyCardKind.KANJI:
        j = (kanji_ref.get(card.term) or {}).get("j")
        return (j, True) if j else (None, False)
    return None, False


def to_out(card: StudyCard, lp: LearningProgress | None, context_count: int = 0,
           vocab_level: int | None = None) -> CardOut:
    level, estimated = effective_level(card)
    if level is None and vocab_level:
        level, estimated = vocab_level, True
    return CardOut(
        jlpt_level=level, jlpt_level_estimated=estimated,
        status=card.status, bookmarked=card.bookmarked, difficulty=card.difficulty, tags=list(card.tags or []),
        context_count=context_count,
        id=card.id, kind=card.kind, term=card.term, reading=card.reading, meaning_id=card.meaning_id,
        details=card.details or {}, note=card.note, source_question_id=card.source_question_id, origin=card.origin,
        created_at=card.created_at,
        srs=None if lp is None else CardSrs(due_at=lp.due_at, interval_days=lp.interval_days, repetitions=lp.repetitions,
                                            correct_count=lp.correct_count, incorrect_count=lp.incorrect_count),
    )


def _progress(db: Session, user_id: uuid.UUID, cards: list[StudyCard]) -> dict[uuid.UUID, LearningProgress]:
    if not cards:
        return {}
    rows = db.scalars(select(LearningProgress).where(
        LearningProgress.user_id == user_id,
        LearningProgress.item_type.in_([LearningItemType.VOCABULARY, LearningItemType.KANJI]),
        LearningProgress.item_id.in_([c.id for c in cards])))
    return {lp.item_id: lp for lp in rows}


def get_owned(db: Session, user: User, card_id: uuid.UUID) -> StudyCard:
    card = db.get(StudyCard, card_id)
    if card is None or card.user_id != user.id:
        raise _not_found()
    return card


def list_cards(db: Session, user: User, kind: StudyCardKind | None, q: str | None, limit: int, offset: int,
               source_question_id: uuid.UUID | None = None, level: int | None = None,
               favorite: bool | None = None) -> tuple[list[CardOut], int]:
    stmt = select(StudyCard).where(StudyCard.user_id == user.id)
    if favorite:
        stmt = stmt.where(favorite_clause())
    if level:
        # Kosakata: level kartu atau level dataset Master Kotoba. Kanji tanpa level: perkiraan referensi KANJIDIC.
        stmt = stmt.outerjoin(Vocabulary, Vocabulary.id == StudyCard.vocabulary_id).where(or_(
            func.coalesce(StudyCard.jlpt_level, Vocabulary.jlpt_level) == level,
            and_(StudyCard.kind == StudyCardKind.KANJI, StudyCard.jlpt_level.is_(None),
                 StudyCard.term.in_(kanji_ref.chars_at_level(level)))))
    if kind:
        stmt = stmt.where(StudyCard.kind == kind)
    if source_question_id:
        stmt = stmt.where(StudyCard.source_question_id == source_question_id)
    if q and q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(StudyCard.term.ilike(like), StudyCard.reading.ilike(like), StudyCard.meaning_id.ilike(like),
                              StudyCard.details["meaning_en"].astext.ilike(like)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    cards = list(db.scalars(stmt.order_by(StudyCard.created_at.desc(), StudyCard.id).limit(limit).offset(offset)))
    prog = _progress(db, user.id, cards)
    vlevels = _vocab_levels(db, cards)
    return [to_out(c, prog.get(c.id), vocab_level=vlevels.get(c.vocabulary_id)) for c in cards], total


def _vocab_levels(db: Session, cards: list[StudyCard]) -> dict[uuid.UUID, int]:
    ids = {c.vocabulary_id for c in cards if c.vocabulary_id and not c.jlpt_level}
    if not ids:
        return {}
    return {i: lv for i, lv in db.execute(select(Vocabulary.id, Vocabulary.jlpt_level).where(Vocabulary.id.in_(ids))) if lv}


def upsert(db: Session, user: User, body: CardIn) -> tuple[StudyCard, bool]:
    """Simpan kartu. Return (kartu, dibuat_baru)."""
    if body.source_question_id is not None:
        question_service.get_visible(db, user, body.source_question_id)
    term, reading = body.term.strip(), body.reading.strip()
    if not term:
        raise HTTPException(422, detail={"code": "empty_term", "message": "Istilah tidak boleh kosong."})
    card = db.scalar(select(StudyCard).where(StudyCard.user_id == user.id, StudyCard.kind == body.kind,
                                             StudyCard.term == term, StudyCard.reading == reading))
    origin = ContentOrigin.AI_GENERATED if body.from_ai else ContentOrigin.USER
    if card is None:
        card = StudyCard(user_id=user.id, kind=body.kind, term=term, reading=reading, meaning_id=body.meaning_id.strip(),
                         details=body.details, note=body.note, source_question_id=body.source_question_id, origin=origin)
        db.add(card)
        db.flush()
        _link(db, user, card)
        return card, True
    # Kartu yang sudah diverifikasi user tidak ditimpa isi AI. Catatan pribadi tidak pernah ditimpa.
    if not (body.from_ai and card.origin == ContentOrigin.USER):
        card.meaning_id = body.meaning_id.strip()
        card.details = {**(card.details or {}), **body.details}
        card.origin = origin
    if card.source_question_id is None:
        card.source_question_id = body.source_question_id
    if body.note and not card.note:
        card.note = body.note
    db.flush()
    _link(db, user, card)
    return card, False


def _link(db: Session, user: User, card: StudyCard) -> None:
    """Kosakata dari kartu hafalan ikut masuk Vocabulary Library (level, set pribadi, tautan database JLPT)."""
    if card.kind == StudyCardKind.VOCABULARY:
        from app.services import vocab_service
        vocab_service.link_card(db, user, card, card.source_question_id)


def patch(db: Session, user: User, card_id: uuid.UUID, body: CardPatch) -> StudyCard:
    card = get_owned(db, user, card_id)
    if body.reading is not None:
        card.reading = body.reading.strip()
    if body.meaning_id is not None:
        card.meaning_id = body.meaning_id.strip()
    if body.details is not None:
        card.details = body.details
    if body.note is not None:
        card.note = body.note or None
    if body.verified:
        card.origin = ContentOrigin.USER
    if body.status is not None:
        card.status = body.status
    if body.bookmarked is not None:
        card.bookmarked = body.bookmarked
    if body.difficulty is not None:
        card.difficulty = body.difficulty or None
    if body.tags is not None:
        card.tags = clean_tags(body.tags)
    db.flush()
    return card


def clean_tags(tags: list[str]) -> list[str]:
    out: list[str] = []
    for t in tags:
        t = t.strip().lstrip("#")[:40]
        if t and t not in out:
            out.append(t)
    return out[:20]


def delete(db: Session, user: User, card_id: uuid.UUID) -> None:
    card = get_owned(db, user, card_id)
    lp = db.get(LearningProgress, (user.id, ITEM_TYPE[card.kind], card.id))
    if lp is not None:
        db.delete(lp)
    db.delete(card)


def review_queue(db: Session, user: User, kind: StudyCardKind | None, limit: int,
                 now: datetime | None = None, due_only: bool = False) -> list[CardOut]:
    """Kartu yang jatuh tempo lebih dulu (paling lama terlambat), lalu kartu baru yang belum pernah direview."""
    now = now or datetime.now(UTC)
    stmt = select(StudyCard).where(StudyCard.user_id == user.id)
    if kind:
        stmt = stmt.where(StudyCard.kind == kind)
    cards = list(db.scalars(stmt))
    prog = _progress(db, user.id, cards)
    due = [c for c in cards if c.id in prog and prog[c.id].due_at is not None and prog[c.id].due_at <= now]
    due.sort(key=lambda c: prog[c.id].due_at)
    new = [] if due_only else sorted((c for c in cards if c.id not in prog), key=lambda c: c.created_at)
    picked = (due + new)[:limit]
    return [to_out(c, prog.get(c.id)) for c in picked]


def review(db: Session, user: User, card_id: uuid.UUID, grade: str, now: datetime | None = None) -> CardOut:
    card = get_owned(db, user, card_id)
    lp = srs.apply(db, user.id, ITEM_TYPE[card.kind], card.id, GRADE_Q[grade], now)
    db.flush()
    return to_out(card, lp)


def stats(db: Session, user: User, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    counts = dict(db.execute(select(StudyCard.kind, func.count()).where(StudyCard.user_id == user.id)
                             .group_by(StudyCard.kind)).all())
    types = [LearningItemType.VOCABULARY, LearningItemType.KANJI]
    tracked = select(LearningProgress).where(LearningProgress.user_id == user.id, LearningProgress.item_type.in_(types))
    due_now = db.scalar(select(func.count()).select_from(tracked.where(LearningProgress.due_at <= now).subquery())) or 0
    reviewed_ids = select(LearningProgress.item_id).where(LearningProgress.user_id == user.id,
                                                          LearningProgress.item_type.in_(types))
    new = db.scalar(select(func.count()).select_from(StudyCard).where(StudyCard.user_id == user.id,
                                                                     StudyCard.id.not_in(reviewed_ids))) or 0
    tz = ZoneInfo(user.settings.timezone if user.settings else "Asia/Jakarta")
    start = datetime.combine(now.astimezone(tz).date(), time.min, tz)
    today = db.scalar(select(func.count()).select_from(tracked.where(LearningProgress.last_reviewed_at >= start,
                                                                     LearningProgress.last_reviewed_at < start + timedelta(days=1)).subquery())) or 0
    week = dict(db.execute(select(StudyCard.kind, func.count()).where(
        StudyCard.user_id == user.id, StudyCard.created_at >= now - timedelta(days=7)).group_by(StudyCard.kind)).all())
    due_24h = db.scalar(select(func.count()).select_from(tracked.where(
        LearningProgress.due_at > now, LearningProgress.due_at <= now + timedelta(days=1)).subquery())) or 0
    return {"vocabulary": counts.get(StudyCardKind.VOCABULARY, 0), "kanji": counts.get(StudyCardKind.KANJI, 0),
            "due_now": due_now, "new": new, "reviewed_today": today,
            "vocabulary_week": week.get(StudyCardKind.VOCABULARY, 0), "kanji_week": week.get(StudyCardKind.KANJI, 0),
            "due_next_24h": due_24h,
            "favorite": db.scalar(select(func.count()).select_from(StudyCard).where(
                StudyCard.user_id == user.id, favorite_clause())) or 0}
