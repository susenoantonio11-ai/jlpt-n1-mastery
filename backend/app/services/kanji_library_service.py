"""Kanji Library per level JLPT (master `kanji` + tabel kanji_*), progress per user lewat study_cards + card_reviews.

Status belajar yang ditampilkan:
- not_started: belum ada kartu, atau kartu `new` tanpa jadwal review
- mastered: kartu `mastered`
- review (perlu diulang): jadwal SM-2 sudah jatuh tempo, atau review terakhir dinilai `again`
- learning: selain itu (kartu learning/familiar)
"""
import csv
import io
import random
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.ai.kanji_translate import BATCH, KANJI_TRANSLATE_VERSION, SYSTEM, KanjiTranslation, prompt
from app.models import (
    CardReview, Kanji, KanjiExample, KanjiLevelSource, KanjiMeaning, KanjiReading, KanjiSource, KanjiStrokeOrder,
    LearningProgress, StudyCard, User,
)
from app.models.enums import CollectionStatus, ContentOrigin, LearningItemType, StudyCardKind
from app.schemas.kanji_library import (
    ExampleOut, KanjiCard, KanjiCardList, KanjiDetailOut, KanjiOverview, LevelSourceOut, LevelStat, QuizOut,
    QuizQuestion, ReadingOut, ReviewOut, SourceOut, SrsOut, StrokeOut, TranslateOut,
)
from app.services import ai_service, card_review_log

LEVEL_NOTE = ("Level JLPT di sini adalah perkiraan komunitas (daftar Jonathan Waller), bukan daftar resmi. "
              "JLPT tidak menerbitkan daftar kanji per level sejak revisi 2010.")
ATTRIBUTION = ("Data kanji: KANJIDIC2 dan JMdict dari EDRDG (CC BY-SA 4.0), urutan goresan KanjiVG oleh Ulrich Apel "
               "(CC BY-SA 3.0), contoh kalimat Tatoeba (CC BY 2.0 FR). Level JLPT perkiraan dari daftar Jonathan Waller "
               "(CC BY). Arti Indonesia bertanda AI perlu dicek.")
LEVELS = (5, 4, 3, 2, 1, 0)


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


# ------------------------------------------------------------------ status user

class _UserState:
    """Kartu kanji user + jadwal + review terakhir, dimuat sekali per request."""

    def __init__(self, db: Session, user: User, now: datetime | None = None):
        self.now = now or datetime.now(UTC)
        self.cards: dict[str, StudyCard] = {}
        cards = db.scalars(select(StudyCard).where(StudyCard.user_id == user.id, StudyCard.kind == StudyCardKind.KANJI)
                           .order_by(StudyCard.kanji_id.is_(None)))  # kartu yang tertaut master didahulukan
        for c in cards:
            ch = c.term.strip()
            if len(ch) == 1 and ch not in self.cards:
                self.cards[ch] = c
        ids = [c.id for c in self.cards.values()]
        self.lp: dict[uuid.UUID, LearningProgress] = {}
        self.last_again: set[uuid.UUID] = set()
        if ids:
            self.lp = {p.item_id: p for p in db.scalars(select(LearningProgress).where(
                LearningProgress.user_id == user.id, LearningProgress.item_type == LearningItemType.KANJI,
                LearningProgress.item_id.in_(ids)))}
            last = (select(CardReview.card_id, CardReview.grade,
                           func.row_number().over(partition_by=CardReview.card_id, order_by=CardReview.reviewed_at.desc()).label("rn"))
                    .where(CardReview.user_id == user.id, CardReview.card_id.in_(ids)).subquery())
            self.last_again = {cid for cid, g in db.execute(select(last.c.card_id, last.c.grade).where(last.c.rn == 1)) if g == "again"}

    def status(self, ch: str) -> str:
        c = self.cards.get(ch)
        if c is None:
            return "not_started"
        if c.status == CollectionStatus.MASTERED:
            return "mastered"
        lp = self.lp.get(c.id)
        if c.status == CollectionStatus.NEW and lp is None:
            return "not_started"
        if c.id in self.last_again or (lp is not None and lp.due_at is not None and lp.due_at <= self.now):
            return "review"
        return "learning"

    def bookmarked(self, ch: str) -> bool:
        c = self.cards.get(ch)
        return bool(c and c.bookmarked)


def _card(k: Kanji, st: _UserState) -> KanjiCard:
    return KanjiCard(character=k.character, level=k.jlpt_level, meaning_id=k.meaning_id, meaning_id_origin=k.meaning_id_origin,
                     meanings_en=list(k.meanings_en or []), onyomi=list(k.onyomi or []), kunyomi=list(k.kunyomi or []),
                     stroke_count=k.stroke_count, frequency=k.frequency, category=k.category, grade=k.grade,
                     status=st.status(k.character), bookmarked=st.bookmarked(k.character), validation_status=k.validation_status)


def _level_clause(level: int):
    return Kanji.level_source.is_(None) & (Kanji.origin == ContentOrigin.SOURCE) if level == 0 else Kanji.jlpt_level == level


# ------------------------------------------------------------------ ringkasan dan daftar

def overview(db: Session, user: User) -> KanjiOverview:
    st = _UserState(db, user)
    rows = db.execute(select(Kanji.character, Kanji.jlpt_level).where(Kanji.origin == ContentOrigin.SOURCE)).all()
    agg = {lv: {"total": 0, "learning": 0, "review": 0, "mastered": 0, "bookmarked": 0} for lv in LEVELS}
    for ch, lv in rows:
        a = agg[lv or 0]
        a["total"] += 1
        s = st.status(ch)
        if s != "not_started":
            a[s] += 1
        if st.bookmarked(ch):
            a["bookmarked"] += 1
    levels = []
    for lv in LEVELS:
        a = agg[lv]
        studied = a["learning"] + a["review"] + a["mastered"]
        levels.append(LevelStat(level=lv, total=a["total"], studied=studied, not_studied=a["total"] - studied,
                                learning=a["learning"], review=a["review"], mastered=a["mastered"], bookmarked=a["bookmarked"],
                                progress_pct=round(100 * a["mastered"] / a["total"], 1) if a["total"] else 0.0))
    ranked = [lv for lv in levels if lv.level]
    total = sum(lv.total for lv in ranked)
    mastered = sum(lv.mastered for lv in ranked)
    return KanjiOverview(levels=levels, total=total, outside_total=agg[0]["total"], studied=sum(lv.studied for lv in ranked),
                         mastered=mastered, review=sum(lv.review for lv in ranked), bookmarked=sum(lv.bookmarked for lv in levels),
                         progress_pct=round(100 * mastered / total, 1) if total else 0.0, level_note=LEVEL_NOTE,
                         attribution=ATTRIBUTION)


def _matches(k: Kanji, q: str, romaji: dict[uuid.UUID, list[str]]) -> bool:
    ql = q.lower()
    hira = "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in q)
    if k.character in q:
        return True
    if any(ql in m.lower() for m in (k.meanings_en or [])) or (k.meaning_id and ql in k.meaning_id.lower()):
        return True
    reads = [r.replace(".", "").replace("-", "") for r in (k.kunyomi or [])] + \
            ["".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in r) for r in (k.onyomi or [])]
    if any(r.startswith(hira) for r in reads):
        return True
    return ql.isascii() and len(ql) >= 2 and any(r.startswith(ql) for r in romaji.get(k.id, []))


def list_kanji(db: Session, user: User, level: int, q: str | None, status: str | None, strokes_min: int | None,
               strokes_max: int | None, category: str | None, bookmarked: bool | None, sort: str, page: int,
               page_size: int) -> KanjiCardList:
    st = _UserState(db, user)
    stmt = select(Kanji).where(Kanji.origin == ContentOrigin.SOURCE)
    if level != -1:
        stmt = stmt.where(_level_clause(level))
    if strokes_min:
        stmt = stmt.where(Kanji.stroke_count >= strokes_min)
    if strokes_max:
        stmt = stmt.where(Kanji.stroke_count <= strokes_max)
    if category:
        stmt = stmt.where(Kanji.category == category)
    ks = list(db.scalars(stmt))
    if q and q.strip():
        romaji: dict[uuid.UUID, list[str]] = {}
        for kid, ro in db.execute(select(KanjiReading.kanji_id, KanjiReading.romaji).where(KanjiReading.kanji_id.in_([k.id for k in ks]))):
            romaji.setdefault(kid, []).append(ro)
        ks = [k for k in ks if _matches(k, q.strip(), romaji)]
    cards = [_card(k, st) for k in ks]
    if status:
        cards = [c for c in cards if c.status == status]
    if bookmarked is not None:
        cards = [c for c in cards if c.bookmarked == bookmarked]
    if sort == "strokes":
        cards.sort(key=lambda c: (c.stroke_count or 99, c.frequency or 9999, c.character))
    elif sort == "strokes_desc":
        cards.sort(key=lambda c: (-(c.stroke_count or 0), c.frequency or 9999, c.character))
    else:  # frekuensi koran (sering dulu); kanji tanpa peringkat di belakang
        cards.sort(key=lambda c: (c.frequency or 9999, c.stroke_count or 99, c.character))
    start = (page - 1) * page_size
    return KanjiCardList(items=cards[start:start + page_size], total=len(cards), page=page, page_size=page_size)


# ------------------------------------------------------------------ detail

def _get(db: Session, ch: str) -> Kanji:
    k = db.scalar(select(Kanji).where(Kanji.character == ch, Kanji.origin == ContentOrigin.SOURCE))
    if k is None:
        raise _err(404, "not_found", "Kanji ini tidak ada di Kanji Library")
    return k


def _ex(e: KanjiExample, src: dict[int, str]) -> ExampleOut:
    return ExampleOut(ja=e.text_ja, reading=e.reading, romaji=e.romaji, en=e.meaning_en, id=e.meaning_id,
                      id_origin=e.meaning_id_origin, vocab_level=e.vocab_jlpt_level, source=src.get(e.source_id, ""),
                      source_ref=e.source_ref)


def _detail(db: Session, k: Kanji, st: _UserState, sources: list[KanjiSource]) -> KanjiDetailOut:
    src = {s.id: s.code for s in sources}
    reads = list(db.scalars(select(KanjiReading).where(KanjiReading.kanji_id == k.id).order_by(KanjiReading.kind, KanjiReading.position)))
    exs = list(db.scalars(select(KanjiExample).where(KanjiExample.kanji_id == k.id).order_by(KanjiExample.kind, KanjiExample.position)))
    so = db.get(KanjiStrokeOrder, k.id)
    lvs = db.execute(select(KanjiLevelSource, KanjiSource.code).join(KanjiSource, KanjiSource.id == KanjiLevelSource.source_id)
                     .where(KanjiLevelSource.kanji_id == k.id)).all()
    used = {r.source_id for r in reads} | {e.source_id for e in exs} | ({so.source_id} if so else set()) | {ls.source_id for ls, _ in lvs}
    c = st.cards.get(k.character)
    lp = st.lp.get(c.id) if c else None
    return KanjiDetailOut(
        **_card(k, st).model_dump(), radical_number=k.radical_number, radical=k.radical, radical_name=k.radical_name,
        old_jlpt_level=k.old_jlpt_level,
        on=[ReadingOut(reading=r.reading, plain=r.plain, romaji=r.romaji) for r in reads if r.kind == "on"],
        kun=[ReadingOut(reading=r.reading, plain=r.plain, romaji=r.romaji) for r in reads if r.kind == "kun"],
        words=[_ex(e, src) for e in exs if e.kind == "word"], sentences=[_ex(e, src) for e in exs if e.kind == "sentence"],
        stroke=StrokeOut(stroke_count=so.stroke_count, matches_reference=so.matches_reference, asset_path=so.asset_path,
                         has_video=so.has_video) if so else None,
        level_sources=[LevelSourceOut(source=code, scheme=ls.scheme, level=ls.level, note=ls.note) for ls, code in lvs],
        sources=[SourceOut(code=s.code, name=s.name, url=s.url, license=s.license, version=s.version)
                 for s in sources if s.id in used or s.code == "kanjidic2"],
        issues=list(k.issues or []), notes=list(k.notes or []), card_id=str(c.id) if c else None,
        srs=SrsOut(due_at=lp.due_at, interval_days=lp.interval_days, repetitions=lp.repetitions, correct_count=lp.correct_count,
                   incorrect_count=lp.incorrect_count) if lp else None,
        level_note=LEVEL_NOTE)


def detail(db: Session, user: User, ch: str) -> KanjiDetailOut:
    return _detail(db, _get(db, ch), _UserState(db, user), list(db.scalars(select(KanjiSource))))


# ------------------------------------------------------------------ status, bookmark, review

def _ensure_card(db: Session, user: User, k: Kanji, st: _UserState) -> StudyCard:
    c = st.cards.get(k.character)
    if c is None:
        c = StudyCard(user_id=user.id, kind=StudyCardKind.KANJI, term=k.character, reading="",
                      meaning_id=k.meaning_id or "; ".join((k.meanings_en or [])[:3]) or k.character,
                      origin=ContentOrigin.SOURCE, jlpt_level=k.jlpt_level, kanji_id=k.id, status=CollectionStatus.NEW,
                      details={"onyomi": list(k.onyomi or []), "kunyomi": list(k.kunyomi or []), "source": "kanji_library"})
        db.add(c)
        db.flush()
        st.cards[k.character] = c
    elif c.kanji_id is None:
        taken = db.scalar(select(StudyCard.id).where(StudyCard.user_id == user.id, StudyCard.kanji_id == k.id))
        if taken is None:
            c.kanji_id = k.id
            c.jlpt_level = c.jlpt_level or k.jlpt_level
    return c


def set_status(db: Session, user: User, ch: str, status: str) -> KanjiDetailOut:
    k = _get(db, ch)
    st = _UserState(db, user)
    c = _ensure_card(db, user, k, st)
    lp = st.lp.get(c.id)
    if status == "not_started":
        c.status = CollectionStatus.NEW
        db.execute(delete(LearningProgress).where(LearningProgress.user_id == user.id, LearningProgress.item_type == LearningItemType.KANJI,
                                                  LearningProgress.item_id == c.id))
    elif status == "mastered":
        c.status = CollectionStatus.MASTERED
    else:
        c.status = CollectionStatus.LEARNING
        if status == "review":
            # "Perlu diulang" = masuk antrean review sekarang
            if lp is None:
                lp = LearningProgress(user_id=user.id, item_type=LearningItemType.KANJI, item_id=c.id)
                db.add(lp)
            lp.due_at = st.now
        elif lp is not None and lp.due_at is not None and lp.due_at <= st.now:
            lp.due_at = None
    db.flush()
    return detail(db, user, ch)


def set_bookmark(db: Session, user: User, ch: str, on: bool) -> KanjiDetailOut:
    k = _get(db, ch)
    c = _ensure_card(db, user, k, _UserState(db, user))
    c.bookmarked = on
    db.flush()
    return detail(db, user, ch)


def review(db: Session, user: User, ch: str, grade: str) -> ReviewOut:
    k = _get(db, ch)
    st = _UserState(db, user)
    c = _ensure_card(db, user, k, st)
    lp, auto = card_review_log.review_card(db, user.id, c, grade, st.now)
    db.flush()
    st2 = _UserState(db, user)
    return ReviewOut(status=st2.status(ch), due_at=lp.due_at, interval_days=lp.interval_days, auto_mastered=auto)


# ------------------------------------------------------------------ belajar: flashcard dan kuis

def study_list(db: Session, user: User, level: int, source: str, limit: int) -> tuple[list[KanjiDetailOut], int]:
    """source: due (jatuh tempo/salah), new (belum dipelajari), bookmark, all."""
    st = _UserState(db, user)
    ks = list(db.scalars(select(Kanji).where(Kanji.origin == ContentOrigin.SOURCE, _level_clause(level))
                         .order_by(Kanji.position)))
    due = [k for k in ks if st.status(k.character) == "review"]
    if source == "due":
        pick = due
    elif source == "new":
        pick = [k for k in ks if st.status(k.character) == "not_started"]
    elif source == "bookmark":
        pick = [k for k in ks if st.bookmarked(k.character)]
    else:
        pick = due + [k for k in ks if st.status(k.character) != "review"]
    sources = list(db.scalars(select(KanjiSource)))
    return [_detail(db, k, st, sources) for k in pick[:limit]], len(due)


def _meaning(k: Kanji) -> str:
    if k.meaning_id:
        return k.meaning_id
    return ", ".join((k.meanings_en or [])[:3])


def _reading(k: Kanji) -> str:
    on = (k.onyomi or [])[:2]
    kun = [r.replace("-", "") for r in (k.kunyomi or [])[:2]]
    return " / ".join(x for x in (", ".join(on), ", ".join(kun)) if x)


def quiz(db: Session, user: User, level: int, mode: str, source: str, n: int, seed: int | None = None) -> QuizOut:
    """Soal pilihan ganda tebak arti atau tebak bacaan. Pengecoh diambil dari kanji di level yang sama."""
    rng = random.Random(seed)
    st = _UserState(db, user)
    ks = [k for k in db.scalars(select(Kanji).where(Kanji.origin == ContentOrigin.SOURCE, _level_clause(level)))
          if (k.meanings_en if mode == "meaning" else (k.onyomi or k.kunyomi))]
    if source == "wrong":
        pool = [k for k in ks if st.status(k.character) == "review"]
    elif source == "bookmark":
        pool = [k for k in ks if st.bookmarked(k.character)]
    elif source == "studied":
        pool = [k for k in ks if st.status(k.character) != "not_started"]
    else:
        pool = ks
    get = _meaning if mode == "meaning" else _reading
    questions = []
    for k in rng.sample(pool, min(n, len(pool))):
        right = get(k)
        others = list({get(o) for o in ks if o.id != k.id and get(o) != right})
        if len(others) < 3:
            continue
        opts = rng.sample(others, 3) + [right]
        rng.shuffle(opts)
        questions.append(QuizQuestion(character=k.character, mode=mode,
                                      prompt=("Apa arti kanji ini?" if mode == "meaning" else "Bagaimana cara membaca kanji ini?"),
                                      options=opts, answer_index=opts.index(right),
                                      hint=(_reading(k) if mode == "meaning" else _meaning(k)) or None))
    return QuizOut(questions=questions, pool=len(pool))


# ------------------------------------------------------------------ AI: arti dan terjemahan Indonesia

def translate(db: Session, user: User, level: int | None, ch: str | None) -> TranslateOut:
    """Isi arti Indonesia kanji + arti contoh kata + terjemahan contoh kalimat (maksimal BATCH kanji per panggilan).
    Hasil disimpan di master (dipakai semua user) dengan origin ai_generated. Client memanggil ulang sampai remaining = 0."""
    stmt = select(Kanji).where(Kanji.origin == ContentOrigin.SOURCE, Kanji.meaning_id.is_(None))
    if ch:
        stmt = stmt.where(Kanji.character == ch)
    elif level is not None:
        stmt = stmt.where(_level_clause(level))
    missing = list(db.scalars(stmt.order_by(Kanji.position).limit(BATCH)))
    if not missing:
        return TranslateOut(filled=0, remaining=0, llm_model=None)
    exs: dict[uuid.UUID, list[KanjiExample]] = {}
    for e in db.scalars(select(KanjiExample).where(KanjiExample.kanji_id.in_([k.id for k in missing]))
                        .order_by(KanjiExample.kind, KanjiExample.position)):
        exs.setdefault(e.kanji_id, []).append(e)
    items = []
    for i, k in enumerate(missing):
        es = exs.get(k.id, [])
        items.append({"index": i, "character": k.character, "meanings_en": list(k.meanings_en or [])[:6],
                      "words": [{"ja": e.text_ja, "reading": e.reading or "", "en": e.meaning_en or ""} for e in es if e.kind == "word"],
                      "sentences": [{"ja": e.text_ja, "en": e.meaning_en or ""} for e in es if e.kind == "sentence"]})
    result, usage = ai_service._call(db, user, system=SYSTEM, content=prompt(items), schema=KanjiTranslation,
                                     prompt_version=KANJI_TRANSLATE_VERSION, purpose="kanji_translate")
    filled = 0
    for it in result.items:
        if not (0 <= it.index < len(missing)) or not it.meaning_id.strip():
            continue
        k = missing[it.index]
        if k.meaning_id:
            continue
        k.meaning_id = it.meaning_id.strip()[:500]
        k.meaning_id_origin = ContentOrigin.AI_GENERATED
        db.add(KanjiMeaning(kanji_id=k.id, lang="id", meaning=k.meaning_id, position=1, origin=ContentOrigin.AI_GENERATED,
                            llm_model=usage.model))
        es = exs.get(k.id, [])
        for e, t in zip([e for e in es if e.kind == "word"], it.words_id):
            if t.strip() and not e.meaning_id:
                e.meaning_id, e.meaning_id_origin = t.strip()[:500], ContentOrigin.AI_GENERATED
        for e, t in zip([e for e in es if e.kind == "sentence"], it.sentences_id):
            if t.strip() and not e.meaning_id:
                e.meaning_id, e.meaning_id_origin = t.strip()[:1000], ContentOrigin.AI_GENERATED
        filled += 1
    db.flush()
    rem = select(func.count()).select_from(Kanji).where(Kanji.origin == ContentOrigin.SOURCE, Kanji.meaning_id.is_(None))
    if ch:
        rem = rem.where(Kanji.character == ch)
    elif level is not None:
        rem = rem.where(_level_clause(level))
    return TranslateOut(filled=filled, remaining=db.scalar(rem) or 0, llm_model=usage.model)


# ------------------------------------------------------------------ ekspor

def export(db: Session, level: int | None, fmt: str) -> tuple[str, str]:
    stmt = select(Kanji).where(Kanji.origin == ContentOrigin.SOURCE).order_by(Kanji.jlpt_level.desc().nulls_last(), Kanji.position)
    if level is not None:
        stmt = stmt.where(_level_clause(level))
    ks = list(db.scalars(stmt))
    if fmt == "json":
        import json
        rows = [{"kanji": k.character, "jlpt_level": f"N{k.jlpt_level}" if k.jlpt_level else None, "level_source": k.level_source,
                 "category": k.category, "strokes": k.stroke_count, "frequency": k.frequency, "radical": k.radical,
                 "onyomi": k.onyomi, "kunyomi": k.kunyomi, "meaning_en": k.meanings_en, "meaning_id": k.meaning_id,
                 "meaning_id_origin": k.meaning_id_origin.value if k.meaning_id_origin else None,
                 "validation_status": k.validation_status} for k in ks]
        return json.dumps({"license": "CC BY-SA 4.0", "attribution": ATTRIBUTION, "level_note": LEVEL_NOTE, "kanji": rows},
                          ensure_ascii=False, indent=1), "application/json"
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(["# " + ATTRIBUTION + " Lisensi file: CC BY-SA 4.0. " + LEVEL_NOTE])
    w.writerow(["kanji", "jlpt_level", "category", "strokes", "frequency", "radical", "onyomi", "kunyomi", "meaning_en",
                "meaning_id", "meaning_id_origin", "validation_status"])
    for k in ks:
        w.writerow([k.character, f"N{k.jlpt_level}" if k.jlpt_level else "", k.category or "", k.stroke_count or "", k.frequency or "",
                    k.radical or "", " ".join(k.onyomi or []), " ".join(k.kunyomi or []), "; ".join(k.meanings_en or []),
                    k.meaning_id or "", k.meaning_id_origin.value if k.meaning_id_origin else "", k.validation_status])
    return buf.getvalue(), "text/csv"
