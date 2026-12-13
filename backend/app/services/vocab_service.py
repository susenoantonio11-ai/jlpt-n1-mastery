"""Vocabulary Library: database kosakata JLPT (master, milik sistem) + koleksi pribadi user (study_cards kind=vocabulary).

Aturan data:
- Master (tabel vocabulary, origin=source): daftar kata dan level dari daftar terbuka (perkiraan, bukan resmi), arti
  Inggris dari JMdict, contoh kalimat dari Tatoeba. Arti Indonesia hanya dari AI (berlabel) atau kosong.
- Koleksi pribadi: satu kartu per kata per user. Kartu yang diambil dari master (source=automatic) merujuk master lewat
  vocabulary_id, jadi data master tidak disalin. Kartu manual (disimpan dari Bank Soal atau diketik) boleh merujuk
  master bila kata yang sama ada, supaya progres set ikut terhitung dan duplikat tercegah.
- Progres belajar = status kartu (new/learning/familiar/mastered) + jadwal SM-2 di learning_progress.
"""
import csv
import io
import random
import uuid
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import and_, func, insert, or_, select
from sqlalchemy.orm import Session

from app.ai.vocab_translate import BATCH, SYSTEM, VOCAB_TRANSLATE_VERSION, VocabTranslation, prompt
from app.models import (
    CollectionContext, LearningProgress, Question, StudyCard, User, VocabExample, VocabSet, Vocabulary,
    question_vocabulary,
)
from app.models.enums import CollectionStatus, ContentOrigin, LearningItemType, StudyCardKind, VocabSource
from app.schemas.vocab import (
    ExampleIn, GradeOut, ImportOut, LevelStat, MyWordIn, MyWordPatch, Overview, QuestionRef, SetList, SetOut, SrsOut,
    StateIn, TranslateOut, VocabExampleOut, VocabWord, WordDetail, WordList,
)
from app.services import ai_service, furigana, srs
from app.services.question_service import visible_clause
from app.services.romaji import to_romaji
from app.services.vocab_ref import POS_LABEL

SET_SIZE = 100
CODES = {1: "N1", 2: "N2", 3: "N3", 4: "N4", 5: "N5"}
ATTRIBUTION = ("Daftar kata dan level JLPT: daftar Jonathan Waller (tanos.co.uk) lewat open-anki-jlpt-decks (MIT). "
               "Level ini perkiraan karena JLPT tidak menerbitkan daftar resmi sejak 2010. Arti Inggris: JMdict (EDRDG, "
               "CC BY-SA 4.0). Contoh kalimat dan terjemahan Inggris: Tatoeba / Tanaka Corpus (CC BY 2.0 FR). "
               "Bacaan contoh dari analisis otomatis (bisa keliru). Arti dan terjemahan Indonesia dibuat AI, perlu dicek.")
GRADE_Q = {"again": 1, "hard": 3, "good": 4, "easy": 5}
MASTERED_INTERVAL = 21  # hari. Kartu dengan interval review sepanjang ini dianggap dikuasai
CSV_FIELDS = ["kanji", "hiragana", "romaji", "arti_id", "meaning_en", "contoh_ja", "contoh_hiragana", "contoh_id",
              "contoh_en", "level", "kategori", "sumber", "status", "ditambahkan"]
VOCAB = StudyCardKind.VOCABULARY


def _err(status: int, code: str, message: str, **extra) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message, **extra})


# ------------------------------------------------------------------ bentuk keluaran

def _master_examples(db: Session, ids: list[uuid.UUID]) -> dict[uuid.UUID, list[VocabExample]]:
    out: dict[uuid.UUID, list[VocabExample]] = {}
    if ids:
        for ex in db.scalars(select(VocabExample).where(VocabExample.vocabulary_id.in_(ids)).order_by(VocabExample.position)):
            out.setdefault(ex.vocabulary_id, []).append(ex)
    return out


def _ex_out(ex: VocabExample) -> VocabExampleOut:
    return VocabExampleOut(ja=ex.sentence_ja, reading=ex.sentence_reading, en=ex.translation_en, id=ex.translation_id,
                           id_origin=ex.translation_id_origin, source=ex.source, source_ref=ex.source_ref)


def _card_example(card: StudyCard) -> VocabExampleOut | None:
    d = card.details or {}
    exs = d.get("examples") or []
    if exs and exs[0].get("ja"):
        e = exs[0]
        fo = (d.get("field_origin") or {}).get("examples")
        return VocabExampleOut(ja=e["ja"], reading=e.get("reading") or None, en=e.get("en") or None,
                               id=e.get("id") or None,
                               id_origin=ContentOrigin.AI_GENERATED if fo == "ai" and card.origin != ContentOrigin.USER
                               else ContentOrigin.USER if e.get("id") else None,
                               source="question" if e.get("from_context") else "user")
    if d.get("example_ja"):
        return VocabExampleOut(ja=d["example_ja"], id=d.get("example_id") or None, source="user")
    return None


def _srs(lp: LearningProgress | None) -> SrsOut | None:
    if lp is None:
        return None
    return SrsOut(due_at=lp.due_at, interval_days=lp.interval_days, repetitions=lp.repetitions,
                  correct_count=lp.correct_count, incorrect_count=lp.incorrect_count)


def _progress_map(db: Session, user: User, card_ids: list[uuid.UUID]) -> dict[uuid.UUID, LearningProgress]:
    if not card_ids:
        return {}
    return {lp.item_id: lp for lp in db.scalars(select(LearningProgress).where(
        LearningProgress.user_id == user.id, LearningProgress.item_type == LearningItemType.VOCABULARY,
        LearningProgress.item_id.in_(card_ids)))}


def _set_numbers(db: Session, ids: set) -> dict[uuid.UUID, int]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return dict(db.execute(select(VocabSet.id, VocabSet.number).where(VocabSet.id.in_(ids))).all())


def _word(v: Vocabulary | None, card: StudyCard | None, ex: VocabExampleOut | None, set_no: dict,
          lp: LearningProgress | None = None) -> VocabWord:
    d = (card.details or {}) if card else {}
    card_meaning = (card.meaning_id or "").strip() if card else ""
    if card_meaning:
        meaning, m_origin = card_meaning, card.origin if card.origin != ContentOrigin.SOURCE else ContentOrigin.USER
    elif v is not None and v.meaning_id:
        meaning, m_origin = v.meaning_id, v.meaning_id_origin
    else:
        meaning, m_origin = None, None
    meanings_en = list(v.meanings_en) if v is not None and v.meanings_en else (
        [d["meaning_en"]] if d.get("meaning_en") else [])
    category = (v.part_of_speech if v is not None else None) or d.get("pos") or None
    level = card.jlpt_level if card is not None and card.jlpt_level else (v.jlpt_level if v is not None else None)
    level_source = None
    if level:
        level_source = "user" if card is not None and card.jlpt_level and (v is None or card.jlpt_level != v.jlpt_level) \
            else "waller_list"
    set_id = card.set_id if card is not None else (v.set_id if v is not None else None)
    return VocabWord(
        vocabulary_id=v.id if v is not None else None, card_id=card.id if card else None,
        term=v.lemma if v is not None else card.term, reading=v.reading if v is not None else card.reading,
        romaji=(v.romaji if v is not None else None) or d.get("romaji") or (to_romaji(card.reading) if card and card.reading else None),
        meaning_id=meaning, meaning_id_origin=m_origin, meanings_en=meanings_en,
        category=category, category_label=POS_LABEL.get(category) if category else None,
        jlpt_level=level, level_source=level_source,
        set_id=set_id, set_number=set_no.get(set_id), position=v.position if v is not None and card is None else None,
        in_collection=card is not None, source=card.vocab_source if card else None,
        status=card.status if card else None, bookmarked=bool(card and card.bookmarked),
        added_at=card.created_at if card else None, example=ex, srs=_srs(lp),
    )


def _words_for_master(db: Session, user: User, masters: list[Vocabulary]) -> list[VocabWord]:
    ids = [v.id for v in masters]
    cards = {c.vocabulary_id: c for c in db.scalars(select(StudyCard).where(
        StudyCard.user_id == user.id, StudyCard.vocabulary_id.in_(ids)))} if ids else {}
    exs = _master_examples(db, ids)
    prog = _progress_map(db, user, [c.id for c in cards.values()])
    set_no = _set_numbers(db, {v.set_id for v in masters})
    out = []
    for v in masters:
        c = cards.get(v.id)
        ex = (_card_example(c) if c else None) or (_ex_out(exs[v.id][0]) if exs.get(v.id) else None)
        # Di tampilan database JLPT, set yang ditampilkan adalah set database (bukan set pribadi kartu)
        w = _word(v, c, ex, set_no, prog.get(c.id) if c else None)
        w.set_id, w.set_number, w.position = v.set_id, set_no.get(v.set_id), v.position
        out.append(w)
    return out


def _words_for_cards(db: Session, user: User, cards: list[StudyCard]) -> list[VocabWord]:
    mids = [c.vocabulary_id for c in cards if c.vocabulary_id]
    masters = {v.id: v for v in db.scalars(select(Vocabulary).where(Vocabulary.id.in_(mids)))} if mids else {}
    exs = _master_examples(db, mids)
    prog = _progress_map(db, user, [c.id for c in cards])
    set_no = _set_numbers(db, {c.set_id for c in cards})
    out = []
    for c in cards:
        v = masters.get(c.vocabulary_id) if c.vocabulary_id else None
        ex = _card_example(c) or (_ex_out(exs[v.id][0]) if v is not None and exs.get(v.id) else None)
        out.append(_word(v, c, ex, set_no, prog.get(c.id)))
    return out


# ------------------------------------------------------------------ set pribadi

def _assign_set(db: Session, user: User, card: StudyCard) -> None:
    """Masukkan kartu ke set pribadi pertama di levelnya yang masih < 100 kata, atau buat set baru."""
    if not card.jlpt_level:
        card.set_id = None
        return
    sets = list(db.scalars(select(VocabSet).where(VocabSet.owner_id == user.id, VocabSet.level == card.jlpt_level)
                           .order_by(VocabSet.number)))
    counts = dict(db.execute(select(StudyCard.set_id, func.count()).where(
        StudyCard.set_id.in_([s.id for s in sets]), StudyCard.id != card.id).group_by(StudyCard.set_id)).all()) if sets else {}
    for s in sets:
        if counts.get(s.id, 0) < SET_SIZE:
            card.set_id = s.id
            return
    s = VocabSet(owner_id=user.id, level=card.jlpt_level, number=(sets[-1].number + 1) if sets else 1)
    db.add(s)
    db.flush()
    card.set_id = s.id


def _own_set(db: Session, user: User, set_id: uuid.UUID) -> VocabSet:
    s = db.get(VocabSet, set_id)
    if s is None or s.owner_id != user.id:
        raise _err(404, "set_not_found", "Set pribadi tidak ditemukan.")
    return s


def create_set(db: Session, user: User, level: int, title: str | None) -> SetOut:
    last = db.scalar(select(func.max(VocabSet.number)).where(VocabSet.owner_id == user.id, VocabSet.level == level)) or 0
    s = VocabSet(owner_id=user.id, level=level, number=last + 1, title=(title or "").strip() or None)
    db.add(s)
    db.flush()
    return _set_out(db, user, s)


# ------------------------------------------------------------------ ringkasan & set

def _status_counts(db: Session, user: User, where) -> dict:
    rows = db.execute(select(StudyCard.status, func.count()).where(
        StudyCard.user_id == user.id, StudyCard.kind == VOCAB, *where).group_by(StudyCard.status)).all()
    return {s: n for s, n in rows}


def overview(db: Session, user: User, now: datetime | None = None) -> Overview:
    now = now or datetime.now(UTC)
    db_tot = dict(db.execute(select(Vocabulary.jlpt_level, func.count()).where(
        Vocabulary.origin == ContentOrigin.SOURCE, Vocabulary.set_id.is_not(None)).group_by(Vocabulary.jlpt_level)).all())
    n_sets = dict(db.execute(select(VocabSet.level, func.count()).where(VocabSet.owner_id.is_(None))
                             .group_by(VocabSet.level)).all())
    eff_level = func.coalesce(StudyCard.jlpt_level, Vocabulary.jlpt_level)
    rows = db.execute(select(eff_level, StudyCard.status, func.count()).select_from(StudyCard)
                      .outerjoin(Vocabulary, Vocabulary.id == StudyCard.vocabulary_id)
                      .where(StudyCard.user_id == user.id, StudyCard.kind == VOCAB)
                      .group_by(eff_level, StudyCard.status)).all()
    per: dict = {}
    for lvl, st, n in rows:
        per.setdefault(lvl, {})[st] = n
    levels = []
    for lvl in (5, 4, 3, 2, 1):
        c = per.get(lvl, {})
        levels.append(LevelStat(level=lvl, code=CODES[lvl], database_total=db_tot.get(lvl, 0), sets=n_sets.get(lvl, 0),
                                collected=sum(c.values()), mastered=c.get(CollectionStatus.MASTERED, 0),
                                learning=c.get(CollectionStatus.LEARNING, 0) + c.get(CollectionStatus.FAMILIAR, 0),
                                new=c.get(CollectionStatus.NEW, 0)))
    tot = _status_counts(db, user, [])
    src = dict(db.execute(select(StudyCard.vocab_source, func.count()).where(
        StudyCard.user_id == user.id, StudyCard.kind == VOCAB).group_by(StudyCard.vocab_source)).all())
    bookmarked = db.scalar(select(func.count()).select_from(StudyCard).where(
        StudyCard.user_id == user.id, StudyCard.kind == VOCAB, StudyCard.bookmarked.is_(True))) or 0
    card_ids = select(StudyCard.id).where(StudyCard.user_id == user.id, StudyCard.kind == VOCAB)
    lp = select(LearningProgress).where(LearningProgress.user_id == user.id,
                                        LearningProgress.item_type == LearningItemType.VOCABULARY,
                                        LearningProgress.item_id.in_(card_ids))
    due = db.scalar(select(func.count()).select_from(lp.where(LearningProgress.due_at <= now).subquery())) or 0
    tz = ZoneInfo(user.settings.timezone if user.settings else "Asia/Jakarta")
    start = datetime.combine(now.astimezone(tz).date(), time.min, tz)
    today = db.scalar(select(func.count()).select_from(lp.where(LearningProgress.last_reviewed_at >= start).subquery())) or 0
    database_total = sum(db_tot.get(lv, 0) for lv in CODES)
    mastered = tot.get(CollectionStatus.MASTERED, 0)
    no_level = per.get(None, {})
    return Overview(
        database_total=database_total, collection_total=sum(tot.values()), mastered=mastered,
        learning=tot.get(CollectionStatus.LEARNING, 0), familiar=tot.get(CollectionStatus.FAMILIAR, 0),
        new=tot.get(CollectionStatus.NEW, 0), bookmarked=bookmarked, due_now=due, reviewed_today=today,
        progress_pct=round(100 * mastered / database_total, 1) if database_total else 0.0, levels=levels,
        manual=src.get(VocabSource.MANUAL, 0), automatic=src.get(VocabSource.AUTOMATIC, 0),
        no_level=sum(no_level.values()), attribution=ATTRIBUTION)


def _set_stats(db: Session, user: User, sets: list[VocabSet]) -> dict[uuid.UUID, dict]:
    sys_ids = [s.id for s in sets if s.owner_id is None]
    own_ids = [s.id for s in sets if s.owner_id is not None]
    stats: dict[uuid.UUID, dict] = {s.id: {"words": 0, "collected": 0, "mastered": 0, "learning": 0, "last": None} for s in sets}
    if sys_ids:
        for sid, n in db.execute(select(Vocabulary.set_id, func.count()).where(Vocabulary.set_id.in_(sys_ids))
                                 .group_by(Vocabulary.set_id)):
            stats[sid]["words"] = n
        rows = db.execute(select(Vocabulary.set_id, StudyCard.status, func.count(), func.max(LearningProgress.last_reviewed_at),
                                 func.max(StudyCard.updated_at))
                          .join(StudyCard, and_(StudyCard.vocabulary_id == Vocabulary.id, StudyCard.user_id == user.id))
                          .outerjoin(LearningProgress, and_(LearningProgress.user_id == user.id,
                                                            LearningProgress.item_type == LearningItemType.VOCABULARY,
                                                            LearningProgress.item_id == StudyCard.id))
                          .where(Vocabulary.set_id.in_(sys_ids)).group_by(Vocabulary.set_id, StudyCard.status))
        for sid, st, n, last_rev, last_upd in rows:
            _acc(stats[sid], st, n, last_rev, last_upd)
    if own_ids:
        rows = db.execute(select(StudyCard.set_id, StudyCard.status, func.count(), func.max(LearningProgress.last_reviewed_at),
                                 func.max(StudyCard.updated_at))
                          .outerjoin(LearningProgress, and_(LearningProgress.user_id == user.id,
                                                            LearningProgress.item_type == LearningItemType.VOCABULARY,
                                                            LearningProgress.item_id == StudyCard.id))
                          .where(StudyCard.user_id == user.id, StudyCard.set_id.in_(own_ids))
                          .group_by(StudyCard.set_id, StudyCard.status))
        for sid, st, n, last_rev, last_upd in rows:
            stats[sid]["words"] += n
            _acc(stats[sid], st, n, last_rev, last_upd)
    return stats


def _acc(s: dict, st, n: int, last_rev, last_upd) -> None:
    s["collected"] += n
    if st == CollectionStatus.MASTERED:
        s["mastered"] += n
    elif st in (CollectionStatus.LEARNING, CollectionStatus.FAMILIAR):
        s["learning"] += n
    for t in (last_rev, last_upd):
        if t and (s["last"] is None or t > s["last"]):
            s["last"] = t


def _set_out(db: Session, user: User, s: VocabSet, st: dict | None = None) -> SetOut:
    st = st or _set_stats(db, user, [s])[s.id]
    words = st["words"]
    return SetOut(id=s.id, level=s.level, number=s.number, title=s.title, personal=s.owner_id is not None,
                  word_count=words, collected=st["collected"], mastered=st["mastered"], learning=st["learning"],
                  progress_pct=round(100 * st["mastered"] / words, 1) if words else 0.0, last_activity=st["last"])


def list_sets(db: Session, user: User, level: int, personal: bool) -> SetList:
    where = VocabSet.owner_id == user.id if personal else VocabSet.owner_id.is_(None)
    sets = list(db.scalars(select(VocabSet).where(where, VocabSet.level == level).order_by(VocabSet.number)))
    stats = _set_stats(db, user, sets)
    return SetList(items=[_set_out(db, user, s, stats[s.id]) for s in sets])


def _visible_set(db: Session, user: User, set_id: uuid.UUID) -> VocabSet:
    s = db.get(VocabSet, set_id)
    if s is None or (s.owner_id is not None and s.owner_id != user.id):
        raise _err(404, "set_not_found", "Set tidak ditemukan.")
    return s


def get_set(db: Session, user: User, set_id: uuid.UUID) -> SetOut:
    return _set_out(db, user, _visible_set(db, user, set_id))


# ------------------------------------------------------------------ daftar kata

def _like(q: str) -> str:
    return "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def set_words(db: Session, user: User, set_id: uuid.UUID, q: str | None, status: str | None, category: str | None,
              bookmarked: bool | None) -> WordList:
    s = _visible_set(db, user, set_id)
    if s.owner_id is None:
        words = _words_for_master(db, user, list(db.scalars(select(Vocabulary).where(Vocabulary.set_id == s.id)
                                                           .order_by(Vocabulary.position))))
    else:
        words = _words_for_cards(db, user, list(db.scalars(select(StudyCard).where(
            StudyCard.user_id == user.id, StudyCard.set_id == s.id).order_by(StudyCard.created_at, StudyCard.id))))
        for i, w in enumerate(words, 1):
            w.position = i
    words = [w for w in words if _keep(w, q, status, category, bookmarked)]
    return WordList(items=words, total=len(words))


def _keep(w: VocabWord, q: str | None, status: str | None, category: str | None, bookmarked: bool | None) -> bool:
    if q and q.strip():
        k = q.strip().lower()
        hay = " ".join([w.term, w.reading, w.romaji or "", w.meaning_id or "", " ".join(w.meanings_en)]).lower()
        if k not in hay:
            return False
    if status:
        if status == "uncollected":
            if w.in_collection:
                return False
        elif (w.status.value if w.status else "new") != status:
            return False
    if category and w.category != category:
        return False
    if bookmarked is not None and w.bookmarked != bookmarked:
        return False
    return True


def search_database(db: Session, user: User, q: str | None, level: int | None, category: str | None,
                    limit: int, offset: int) -> WordList:
    stmt = select(Vocabulary).where(Vocabulary.origin == ContentOrigin.SOURCE, Vocabulary.set_id.is_not(None))
    if level:
        stmt = stmt.where(Vocabulary.jlpt_level == level)
    if category:
        stmt = stmt.where(Vocabulary.part_of_speech == category)
    if q and q.strip():
        like = _like(q)
        stmt = stmt.where(or_(Vocabulary.lemma.ilike(like), Vocabulary.reading.ilike(like), Vocabulary.romaji.ilike(like),
                              Vocabulary.meaning_id.ilike(like), func.array_to_string(Vocabulary.meanings_en, " ").ilike(like)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    exact = (Vocabulary.lemma == q.strip()) | (Vocabulary.reading == q.strip()) if q and q.strip() else None
    order = ([exact.desc()] if exact is not None else []) + [Vocabulary.jlpt_level.desc(), Vocabulary.freq_rank, Vocabulary.position]
    masters = list(db.scalars(stmt.order_by(*order).limit(limit).offset(offset)))
    return WordList(items=_words_for_master(db, user, masters), total=total)


def my_words(db: Session, user: User, q: str | None, level: int | None, set_id: uuid.UUID | None, source: str | None,
             status: str | None, category: str | None, bookmarked: bool | None, sort: str, limit: int, offset: int) -> WordList:
    stmt = (select(StudyCard).outerjoin(Vocabulary, Vocabulary.id == StudyCard.vocabulary_id)
            .where(StudyCard.user_id == user.id, StudyCard.kind == VOCAB))
    if level == 0:
        stmt = stmt.where(func.coalesce(StudyCard.jlpt_level, Vocabulary.jlpt_level).is_(None))
    elif level:
        stmt = stmt.where(func.coalesce(StudyCard.jlpt_level, Vocabulary.jlpt_level) == level)
    if set_id:
        stmt = stmt.where(StudyCard.set_id == set_id)
    if source:
        stmt = stmt.where(StudyCard.vocab_source == source)
    if status:
        stmt = stmt.where(StudyCard.status == status)
    if category:
        stmt = stmt.where(func.coalesce(Vocabulary.part_of_speech, StudyCard.details["pos"].astext) == category)
    if bookmarked is not None:
        stmt = stmt.where(StudyCard.bookmarked.is_(bookmarked))
    if q and q.strip():
        like = _like(q)
        stmt = stmt.where(or_(StudyCard.term.ilike(like), StudyCard.reading.ilike(like), StudyCard.meaning_id.ilike(like),
                              StudyCard.details["meaning_en"].astext.ilike(like), StudyCard.details["romaji"].astext.ilike(like),
                              Vocabulary.romaji.ilike(like), Vocabulary.meaning_id.ilike(like),
                              func.array_to_string(Vocabulary.meanings_en, " ").ilike(like)))
    total = db.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    order = {"recent": [StudyCard.created_at.desc()], "term": [StudyCard.reading, StudyCard.term],
             "level": [func.coalesce(StudyCard.jlpt_level, Vocabulary.jlpt_level).desc().nulls_last(), StudyCard.created_at]}
    cards = list(db.scalars(stmt.order_by(*order.get(sort, order["recent"]), StudyCard.id).limit(limit).offset(offset)))
    return WordList(items=_words_for_cards(db, user, cards), total=total)


# ------------------------------------------------------------------ detail

def _master(db: Session, vid: uuid.UUID) -> Vocabulary:
    v = db.get(Vocabulary, vid)
    if v is None or v.origin != ContentOrigin.SOURCE:
        raise _err(404, "word_not_found", "Kosakata tidak ditemukan di database JLPT.")
    return v


def _own_card(db: Session, user: User, card_id: uuid.UUID) -> StudyCard:
    c = db.get(StudyCard, card_id)
    if c is None or c.user_id != user.id or c.kind != VOCAB:
        raise _err(404, "card_not_found", "Kosakata tidak ditemukan di koleksi kamu.")
    return c


def _questions_for(db: Session, user: User, v: Vocabulary | None, card: StudyCard | None) -> list[QuestionRef]:
    refs: dict[uuid.UUID, QuestionRef] = {}
    if card is not None:
        for ctx, q in db.execute(select(CollectionContext, Question).join(Question, Question.id == CollectionContext.question_id)
                                 .where(CollectionContext.card_id == card.id, visible_clause(user.id))
                                 .order_by(CollectionContext.created_at.desc()).limit(20)):
            refs.setdefault(q.id, QuestionRef(id=q.id, code=q.code, snippet=q.stem_ja[:140], sentence=ctx.sentence))
    if v is not None:
        for q in db.scalars(select(Question).join(question_vocabulary, question_vocabulary.c.question_id == Question.id)
                            .where(question_vocabulary.c.vocabulary_id == v.id, visible_clause(user.id)).limit(20)):
            refs.setdefault(q.id, QuestionRef(id=q.id, code=q.code, snippet=q.stem_ja[:140]))
    return list(refs.values())


def _detail(db: Session, user: User, v: Vocabulary | None, card: StudyCard | None) -> WordDetail:
    words = _words_for_cards(db, user, [card]) if card is not None else _words_for_master(db, user, [v])
    w = words[0]
    examples: list[VocabExampleOut] = []
    if card is not None:
        d = card.details or {}
        for e in d.get("examples") or []:
            if e.get("ja"):
                examples.append(VocabExampleOut(ja=e["ja"], reading=e.get("reading") or None, en=e.get("en") or None,
                                                id=e.get("id") or None, source="question" if e.get("from_context") else "user",
                                                id_origin=ContentOrigin.USER if e.get("id") else None))
    if v is not None:
        examples += [_ex_out(ex) for ex in _master_examples(db, [v.id]).get(v.id, [])]
    from app.services import furigana
    for ex in examples[:12]:
        ex.tokens = furigana.tokens(ex.ja)
    pos = list(v.pos) if v is not None else ([card.details.get("pos")] if card and (card.details or {}).get("pos") else [])
    return WordDetail(**w.model_dump(), pos=pos, examples=examples, questions=_questions_for(db, user, v, card),
                      note=card.note if card else None, attribution=ATTRIBUTION)


def word_detail(db: Session, user: User, vid: uuid.UUID) -> WordDetail:
    v = _master(db, vid)
    card = db.scalar(select(StudyCard).where(StudyCard.user_id == user.id, StudyCard.vocabulary_id == v.id))
    return _detail(db, user, v, card)


def card_detail(db: Session, user: User, card_id: uuid.UUID) -> WordDetail:
    card = _own_card(db, user, card_id)
    v = db.get(Vocabulary, card.vocabulary_id) if card.vocabulary_id else None
    return _detail(db, user, v, card)


# ------------------------------------------------------------------ koleksi

def find_master(db: Session, term: str, reading: str) -> Vocabulary | None:
    term, reading = term.strip(), reading.strip()
    stmt = select(Vocabulary).where(Vocabulary.origin == ContentOrigin.SOURCE, Vocabulary.lemma == term)
    if reading:
        return db.scalar(stmt.where(Vocabulary.reading == reading))
    hits = list(db.scalars(stmt.limit(2)))
    return hits[0] if len(hits) == 1 else None


def _existing_card(db: Session, user: User, term: str, reading: str, vid: uuid.UUID | None) -> StudyCard | None:
    conds = [and_(StudyCard.term == term, StudyCard.reading == reading)]
    if vid:
        conds.append(StudyCard.vocabulary_id == vid)
    return db.scalar(select(StudyCard).where(StudyCard.user_id == user.id, StudyCard.kind == VOCAB, or_(*conds)).limit(1))


def link_card(db: Session, user: User, card: StudyCard, question_id: uuid.UUID | None = None) -> None:
    """Dipanggil setelah kartu kosakata dibuat/diubah dari fitur lain (mis. simpan dari Bank Soal): hubungkan ke master,
    pindahkan level dari details, isi set pribadi, dan catat rujukan soal di question_vocabulary."""
    if card.kind != VOCAB:
        return
    if card.vocabulary_id is None:
        v = find_master(db, card.term, card.reading)
        if v is not None and db.scalar(select(StudyCard.id).where(StudyCard.user_id == user.id,
                                                                  StudyCard.vocabulary_id == v.id)) is None:
            card.vocabulary_id = v.id
    lvl = (card.details or {}).get("jlpt")
    if card.jlpt_level is None and isinstance(lvl, int) and 1 <= lvl <= 5:
        card.jlpt_level = lvl
    if card.jlpt_level is None and card.vocabulary_id:
        card.jlpt_level = db.scalar(select(Vocabulary.jlpt_level).where(Vocabulary.id == card.vocabulary_id))
    if card.set_id is None:
        _assign_set(db, user, card)
    if question_id and card.vocabulary_id:
        exists = db.execute(select(question_vocabulary).where(question_vocabulary.c.question_id == question_id,
                                                              question_vocabulary.c.vocabulary_id == card.vocabulary_id)).first()
        if not exists:
            db.execute(insert(question_vocabulary).values(question_id=question_id, vocabulary_id=card.vocabulary_id))
    db.flush()


def collect(db: Session, user: User, vid: uuid.UUID, state: StateIn | None = None) -> tuple[StudyCard, bool]:
    """Ambil kata dari database JLPT ke koleksi (source=automatic). Idempoten: kata yang sudah ada tidak diduplikasi."""
    v = _master(db, vid)
    card = _existing_card(db, user, v.lemma, v.reading, v.id)
    created = False
    if card is None:
        card = StudyCard(user_id=user.id, kind=VOCAB, term=v.lemma, reading=v.reading, meaning_id="", details={},
                         origin=ContentOrigin.SOURCE, vocabulary_id=v.id, jlpt_level=v.jlpt_level,
                         vocab_source=VocabSource.AUTOMATIC)
        db.add(card)
        db.flush()
        _assign_set(db, user, card)
        created = True
    elif card.vocabulary_id is None:
        card.vocabulary_id = v.id
    if state is not None:
        if state.status is not None:
            card.status = state.status
        if state.bookmarked is not None:
            card.bookmarked = state.bookmarked
    db.flush()
    return card, created


def set_state(db: Session, user: User, vid: uuid.UUID, body: StateIn) -> WordDetail:
    collect(db, user, vid, body)
    return word_detail(db, user, vid)


def _example_dict(e: ExampleIn | None) -> dict | None:
    if e is None or not e.ja.strip():
        return None
    ja = e.ja.strip()
    reading = e.reading.strip() or furigana.reading_of(ja)
    return {"ja": ja, "reading": reading, "id": e.id.strip(), "en": e.en.strip()}


def create_word(db: Session, user: User, body: MyWordIn) -> WordDetail:
    return card_detail(db, user, _create_card(db, user, body).id)


def _create_card(db: Session, user: User, body: MyWordIn) -> StudyCard:
    term, reading = body.term.strip(), body.reading.strip()
    if not term:
        raise _err(422, "empty_term", "Kosakata tidak boleh kosong.")
    if not reading:
        reading = furigana.reading_of(term)
    v = find_master(db, term, reading)
    dup = _existing_card(db, user, term, reading, v.id if v else None)
    if dup is not None:
        raise _err(409, "duplicate", "Kosakata ini sudah ada di koleksi kamu.", card_id=str(dup.id))
    details = {"meaning_en": body.meaning_en.strip(), "pos": body.category.strip(), "romaji": body.romaji.strip() or to_romaji(reading),
               "field_origin": {}}
    ex = _example_dict(body.example)
    if ex:
        details["examples"] = [ex]
        details["example_ja"], details["example_id"] = ex["ja"], ex["id"]
    card = StudyCard(user_id=user.id, kind=VOCAB, term=term, reading=reading, meaning_id=body.meaning_id.strip(),
                     details=details, note=(body.note or "").strip() or None, origin=ContentOrigin.USER,
                     status=body.status, bookmarked=body.bookmarked, vocabulary_id=v.id if v else None,
                     jlpt_level=body.jlpt_level or (v.jlpt_level if v else None), vocab_source=VocabSource.MANUAL)
    db.add(card)
    db.flush()
    if body.set_id:
        s = _own_set(db, user, body.set_id)
        card.jlpt_level = s.level
        card.set_id = s.id
    else:
        _assign_set(db, user, card)
    db.flush()
    return card


def update_word(db: Session, user: User, card_id: uuid.UUID, body: MyWordPatch) -> WordDetail:
    card = _own_card(db, user, card_id)
    d = dict(card.details or {})
    if body.reading is not None and body.reading.strip() != card.reading:
        reading = body.reading.strip()
        clash = db.scalar(select(StudyCard.id).where(StudyCard.user_id == user.id, StudyCard.kind == VOCAB,
                                                     StudyCard.term == card.term, StudyCard.reading == reading,
                                                     StudyCard.id != card.id))
        if clash:
            raise _err(409, "duplicate", "Kosakata dengan bacaan ini sudah ada di koleksi kamu.", card_id=str(clash))
        card.reading = reading
    if body.romaji is not None:
        d["romaji"] = body.romaji.strip()
    if body.meaning_id is not None:
        card.meaning_id = body.meaning_id.strip()
        if card.origin != ContentOrigin.USER and card.meaning_id:
            card.origin = ContentOrigin.USER
    if body.meaning_en is not None:
        d["meaning_en"] = body.meaning_en.strip()
    if body.category is not None:
        d["pos"] = body.category.strip()
    if body.example is not None:
        ex = _example_dict(body.example)
        exs = [e for e in (d.get("examples") or [])[1:]]
        d["examples"] = ([ex] if ex else []) + exs
        d["example_ja"], d["example_id"] = (ex["ja"], ex["id"]) if ex else ("", "")
    card.details = d
    if body.jlpt_level is not None and body.set_id is None:
        new_level = body.jlpt_level or None
        if new_level != card.jlpt_level:
            card.jlpt_level = new_level
            card.set_id = None
            _assign_set(db, user, card)
    if body.set_id is not None:
        s = _own_set(db, user, body.set_id)
        n = db.scalar(select(func.count()).select_from(StudyCard).where(StudyCard.set_id == s.id, StudyCard.id != card.id)) or 0
        if n >= SET_SIZE and card.set_id != s.id:
            raise _err(409, "set_full", f"Set ini sudah berisi {SET_SIZE} kata. Pilih set lain atau buat set baru.")
        card.set_id, card.jlpt_level = s.id, s.level
    if body.status is not None:
        card.status = body.status
    if body.bookmarked is not None:
        card.bookmarked = body.bookmarked
    db.flush()
    return card_detail(db, user, card.id)


def delete_word(db: Session, user: User, card_id: uuid.UUID) -> None:
    card = _own_card(db, user, card_id)
    lp = db.get(LearningProgress, (user.id, LearningItemType.VOCABULARY, card.id))
    if lp is not None:
        db.delete(lp)
    db.delete(card)
    db.flush()


# ------------------------------------------------------------------ AI: arti & terjemahan Indonesia

def translate_set(db: Session, user: User, set_id: uuid.UUID) -> TranslateOut:
    """Isi arti Indonesia + terjemahan contoh untuk maksimal BATCH kata master di set yang belum punya. Client memanggil
    berulang sampai remaining = 0. Hasil disimpan di master (dipakai semua user) dengan origin ai_generated."""
    s = _visible_set(db, user, set_id)
    if s.owner_id is not None:
        raise _err(422, "personal_set", "Terjemahan otomatis hanya untuk set database JLPT. Kata pribadi bisa diedit langsung.")
    missing = list(db.scalars(select(Vocabulary).where(Vocabulary.set_id == s.id, Vocabulary.meaning_id.is_(None))
                              .order_by(Vocabulary.position)))
    if not missing:
        return TranslateOut(filled=0, remaining=0, llm_model=None)
    batch = missing[:BATCH]
    exs = _master_examples(db, [v.id for v in batch])
    words = []
    for i, v in enumerate(batch):
        ex = (exs.get(v.id) or [None])[0]
        words.append({"index": i, "term": v.lemma, "reading": v.reading, "meanings_en": list(v.meanings_en)[:3],
                      "example_ja": ex.sentence_ja if ex else "", "example_en": ex.translation_en if ex else ""})
    result, usage = ai_service._call(db, user, system=SYSTEM, content=prompt(words), schema=VocabTranslation,
                                     prompt_version=VOCAB_TRANSLATE_VERSION, purpose="vocab_translate")
    filled = 0
    for it in result.items:
        if not (0 <= it.index < len(batch)) or not it.meaning_id.strip():
            continue
        v = batch[it.index]
        if v.meaning_id:
            continue
        v.meaning_id = it.meaning_id.strip()[:2000]
        v.meaning_id_origin = ContentOrigin.AI_GENERATED
        v.llm_model = usage.model
        ex = (exs.get(v.id) or [None])[0]
        if ex is not None and it.example_id.strip() and not ex.translation_id:
            ex.translation_id = it.example_id.strip()[:2000]
            ex.translation_id_origin = ContentOrigin.AI_GENERATED
        filled += 1
    db.flush()
    remaining = db.scalar(select(func.count()).select_from(Vocabulary).where(
        Vocabulary.set_id == s.id, Vocabulary.meaning_id.is_(None))) or 0
    return TranslateOut(filled=filled, remaining=remaining, llm_model=usage.model)


# ------------------------------------------------------------------ belajar (flashcard + SRS)

def study_session(db: Session, user: User, mode: str, set_id: uuid.UUID | None, level: int | None, limit: int,
                  now: datetime | None = None) -> list[VocabWord]:
    now = now or datetime.now(UTC)
    if mode == "set":
        if not set_id:
            raise _err(422, "set_required", "Pilih set yang ingin dipelajari.")
        words = set_words(db, user, set_id, None, None, None, None).items
        # Yang belum dikuasai lebih dulu, urutan asli set dipertahankan
        words.sort(key=lambda w: (w.status == CollectionStatus.MASTERED, w.position or 0))
        return words[:limit]
    base = (select(StudyCard).outerjoin(Vocabulary, Vocabulary.id == StudyCard.vocabulary_id)
            .where(StudyCard.user_id == user.id, StudyCard.kind == VOCAB))
    if level:
        base = base.where(func.coalesce(StudyCard.jlpt_level, Vocabulary.jlpt_level) == level)
    lp_join = and_(LearningProgress.user_id == user.id, LearningProgress.item_type == LearningItemType.VOCABULARY,
                   LearningProgress.item_id == StudyCard.id)
    if mode == "due":
        cards = list(db.scalars(base.join(LearningProgress, lp_join).where(LearningProgress.due_at <= now)
                                .order_by(LearningProgress.due_at).limit(limit)))
    elif mode == "incorrect":
        cards = list(db.scalars(base.join(LearningProgress, lp_join).where(LearningProgress.incorrect_count > 0)
                                .order_by((LearningProgress.incorrect_count - LearningProgress.correct_count).desc(),
                                          LearningProgress.last_reviewed_at.desc()).limit(limit)))
    elif mode == "random":
        if level and not db.scalar(select(func.count()).select_from(base.subquery())):
            # Belum ada koleksi di level ini: ambil acak dari database JLPT
            ids = list(db.scalars(select(Vocabulary.id).where(Vocabulary.jlpt_level == level, Vocabulary.set_id.is_not(None))))
            pick = random.sample(ids, min(limit, len(ids)))
            return _words_for_master(db, user, list(db.scalars(select(Vocabulary).where(Vocabulary.id.in_(pick)))))
        cards = list(db.scalars(base.where(StudyCard.status != CollectionStatus.MASTERED).order_by(func.random()).limit(limit)))
    elif mode == "daily":
        due = list(db.scalars(base.join(LearningProgress, lp_join).where(LearningProgress.due_at <= now)
                              .order_by(LearningProgress.due_at).limit(limit)))
        reviewed = select(LearningProgress.item_id).where(LearningProgress.user_id == user.id,
                                                          LearningProgress.item_type == LearningItemType.VOCABULARY)
        new = list(db.scalars(base.where(StudyCard.id.not_in(reviewed)).order_by(StudyCard.created_at)
                              .limit(max(0, min(10, limit - len(due))))))
        cards = due + new
        if len(cards) < min(limit, 10):
            # Koleksi masih sedikit: lengkapi dengan kata database yang belum dikoleksi (level termudah dulu)
            taken = select(StudyCard.vocabulary_id).where(StudyCard.user_id == user.id, StudyCard.vocabulary_id.is_not(None))
            q = select(Vocabulary).where(Vocabulary.set_id.is_not(None), Vocabulary.id.not_in(taken))
            if level:
                q = q.where(Vocabulary.jlpt_level == level)
            extra = list(db.scalars(q.order_by(Vocabulary.jlpt_level.desc(), Vocabulary.freq_rank, Vocabulary.position)
                                    .limit(min(limit, 10) - len(cards))))
            return _words_for_cards(db, user, cards) + _words_for_master(db, user, extra)
    else:
        raise _err(422, "bad_mode", "Mode belajar tidak dikenal.")
    return _words_for_cards(db, user, cards)


def grade(db: Session, user: User, vid: uuid.UUID | None, card_id: uuid.UUID | None, g: str,
          now: datetime | None = None) -> GradeOut:
    if card_id:
        card = _own_card(db, user, card_id)
    elif vid:
        card, _ = collect(db, user, vid)
    else:
        raise _err(422, "word_required", "Kirim vocabulary_id atau card_id.")
    lp = srs.apply(db, user.id, LearningItemType.VOCABULARY, card.id, GRADE_Q[g], now)
    auto = False
    if card.status == CollectionStatus.NEW:
        card.status = CollectionStatus.LEARNING
    if g == "again" and card.status == CollectionStatus.MASTERED:
        card.status = CollectionStatus.LEARNING
    elif lp.interval_days >= MASTERED_INTERVAL and card.status != CollectionStatus.MASTERED:
        card.status, auto = CollectionStatus.MASTERED, True
    db.flush()
    return GradeOut(word=_words_for_cards(db, user, [card])[0], auto_mastered=auto)


def progress(db: Session, user: User, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    ov = overview(db, user, now)
    card_ids = select(StudyCard.id).where(StudyCard.user_id == user.id, StudyCard.kind == VOCAB)
    tz = ZoneInfo(user.settings.timezone if user.settings else "Asia/Jakarta")
    today = now.astimezone(tz).date()
    days = []
    for i in range(7):
        d0 = datetime.combine(today + timedelta(days=i), time.min, tz)
        lo = None if i == 0 else d0
        q = select(func.count()).select_from(LearningProgress).where(
            LearningProgress.user_id == user.id, LearningProgress.item_type == LearningItemType.VOCABULARY,
            LearningProgress.item_id.in_(card_ids), LearningProgress.due_at < d0 + timedelta(days=1))
        if lo is not None:
            q = q.where(LearningProgress.due_at >= lo)
        days.append({"date": (today + timedelta(days=i)).isoformat(), "due": db.scalar(q) or 0})
    return {"overview": ov, "status_by_level": [lv.model_dump() for lv in ov.levels], "due_by_day": days}


# ------------------------------------------------------------------ CSV

def export_csv(db: Session, user: User) -> str:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(CSV_FIELDS)
    cards = list(db.scalars(select(StudyCard).where(StudyCard.user_id == user.id, StudyCard.kind == VOCAB)
                            .order_by(StudyCard.created_at, StudyCard.id)))
    for word in _words_for_cards(db, user, cards):
        ex = word.example
        w.writerow([word.term, word.reading, word.romaji or "", word.meaning_id or "", "; ".join(word.meanings_en),
                    ex.ja if ex else "", (ex.reading or "") if ex else "", (ex.id or "") if ex else "",
                    (ex.en or "") if ex else "", f"N{word.jlpt_level}" if word.jlpt_level else "", word.category or "",
                    word.source.value if word.source else "", word.status.value if word.status else "",
                    word.added_at.date().isoformat() if word.added_at else ""])
    return "﻿" + buf.getvalue()  # BOM supaya Excel membaca UTF-8


ALIASES = {"kanji": "kanji", "kosakata": "kanji", "word": "kanji", "term": "kanji", "hiragana": "hiragana",
           "reading": "hiragana", "bacaan": "hiragana", "romaji": "romaji", "arti_id": "arti_id", "arti": "arti_id",
           "indonesia": "arti_id", "meaning_id": "arti_id", "meaning_en": "meaning_en", "english": "meaning_en",
           "inggris": "meaning_en", "contoh_ja": "contoh_ja", "example": "contoh_ja", "contoh_hiragana": "contoh_hiragana",
           "contoh_id": "contoh_id", "contoh_en": "contoh_en", "level": "level", "jlpt": "level", "kategori": "kategori",
           "category": "kategori", "status": "status"}
MAX_IMPORT = 2000


def import_csv(db: Session, user: User, text: str) -> ImportOut:
    text = text.lstrip("﻿")
    try:
        dialect = csv.Sniffer().sniff(text[:2000], delimiters=",;\t")
    except csv.Error:
        dialect = csv.excel
    reader = csv.reader(io.StringIO(text), dialect)
    rows = list(reader)
    if not rows:
        raise _err(422, "empty_csv", "File CSV kosong.")
    header = [ALIASES.get(h.strip().lower().replace(" ", "_"), "") for h in rows[0]]
    if "kanji" not in header:
        raise _err(422, "bad_header", "Baris pertama CSV harus berisi judul kolom, minimal kolom 'kanji'. "
                                      "Contoh: kanji,hiragana,arti_id,meaning_en,level")
    if len(rows) - 1 > MAX_IMPORT:
        raise _err(422, "too_many_rows", f"Maksimal {MAX_IMPORT} baris per impor.")
    created, dups, errors = 0, 0, []
    for n, row in enumerate(rows[1:], start=2):
        rec = {header[i]: (row[i] or "").strip() for i in range(min(len(row), len(header))) if header[i]}
        term = rec.get("kanji", "")
        if not term:
            continue
        if len(term) > 64:
            errors.append(f"Baris {n}: kosakata terlalu panjang.")
            continue
        lvl_raw = rec.get("level", "").upper().lstrip("N")
        level = int(lvl_raw) if lvl_raw in {"1", "2", "3", "4", "5"} else None
        status = rec.get("status", "").lower()
        try:
            body = MyWordIn(term=term, reading=rec.get("hiragana", "")[:128], romaji=rec.get("romaji", "")[:160],
                        meaning_id=rec.get("arti_id", "")[:2000], meaning_en=rec.get("meaning_en", "")[:1000],
                        category=rec.get("kategori", "")[:20], jlpt_level=level,
                        example=ExampleIn(ja=rec.get("contoh_ja", "")[:400], reading=rec.get("contoh_hiragana", "")[:800],
                                          id=rec.get("contoh_id", "")[:600], en=rec.get("contoh_en", "")[:600]),
                        status=status if status in {s.value for s in CollectionStatus} else CollectionStatus.NEW)
        except ValueError:
            errors.append(f"Baris {n}: isi kolom tidak valid.")
            continue
        try:
            with db.begin_nested():
                _create_card(db, user, body)
            created += 1
        except HTTPException as e:
            if e.status_code == 409:
                dups += 1
            else:
                errors.append(f"Baris {n}: {e.detail.get('message') if isinstance(e.detail, dict) else e.detail}")
        if len(errors) > 50:
            errors.append("Terlalu banyak kesalahan, impor dihentikan.")
            break
    db.flush()
    return ImportOut(created=created, duplicates=dups, errors=errors)
