"""Kanji Library dan Kosakata Library.

Tidak ada tabel baru: isi library dirangkum dari data yang sudah ada.
- Kosakata: pembahasan AI kind=vocabulary di soal yang boleh dilihat user, kartu belajar (study_cards), dan
  kosakata hasil transkrip audio milik user.
- Kanji: semua kanji yang muncul di teks soal (dihitung per soal), dilengkapi info on/kun/arti dari pembahasan AI
  kind=kanji, kartu kanji, dan tabel kanji bila terisi.
Kartu yang sudah dicek user (origin=user) menang atas isi AI.
"""
import re
import uuid
from dataclasses import dataclass, field

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Kanji, MediaAsset, MediaFolder, Question, QuestionExplanation, QuestionOption, StudyCard, User
from app.models.enums import ContentOrigin, ExplanationKind, MediaKind, StudyCardKind
from app.schemas.library import (
    KanjiDetail, KanjiEntry, KanjiList, LibAudio, LibQuestion, VocabDetail, VocabEntry, VocabList,
)
from app.services.question_service import visible_clause

KANJI_RE = re.compile(r"[一-鿿㐀-䶿]")
MAX_EXPL_ROWS = 20000


@dataclass
class _Vocab:
    word: str
    reading: str = ""
    meaning_id: str = ""
    note_id: str | None = None
    questions: set = field(default_factory=set)
    audios: set = field(default_factory=set)
    card_id: uuid.UUID | None = None
    origin: str = ContentOrigin.AI_GENERATED.value


def _clean(v) -> str:
    return str(v).strip() if v else ""


def _vocab_map(db: Session, user: User) -> dict[str, _Vocab]:
    out: dict[str, _Vocab] = {}

    def take(word, reading, meaning, note) -> _Vocab | None:
        word = _clean(word)
        if not word or len(word) > 64:
            return None
        v = out.get(word)
        if v is None:
            v = out[word] = _Vocab(word=word)
        if not v.reading and reading:
            v.reading = _clean(reading)
        if not v.meaning_id and meaning:
            v.meaning_id = _clean(meaning)
        if not v.note_id and note:
            v.note_id = _clean(note)
        return v

    rows = db.execute(
        select(QuestionExplanation.question_id, QuestionExplanation.content)
        .join(Question, Question.id == QuestionExplanation.question_id)
        .where(visible_clause(user.id), QuestionExplanation.kind == ExplanationKind.VOCABULARY)
        .limit(MAX_EXPL_ROWS)).all()
    for qid, content in rows:
        for it in (content or {}).get("items", []) if isinstance(content, dict) else []:
            if isinstance(it, dict) and (v := take(it.get("word"), it.get("reading"), it.get("meaning_id"), it.get("note_id"))):
                v.questions.add(qid)
    for aid, vocab in db.execute(select(MediaAsset.id, MediaAsset.transcript_vocab).where(
            MediaAsset.owner_id == user.id, MediaAsset.kind == MediaKind.AUDIO, MediaAsset.transcript_vocab.is_not(None))):
        for it in vocab or []:
            if isinstance(it, dict) and (v := take(it.get("word"), it.get("reading"), it.get("meaning_id"), it.get("note_id"))):
                v.audios.add(aid)
    for c in db.scalars(select(StudyCard).where(StudyCard.user_id == user.id, StudyCard.kind == StudyCardKind.VOCABULARY)):
        v = take(c.term, c.reading, c.meaning_id, c.note)
        if v is None:
            continue
        v.card_id = c.id
        if c.origin == ContentOrigin.USER:  # isi yang sudah dicek user menang
            v.reading, v.meaning_id, v.origin = c.reading or v.reading, c.meaning_id, ContentOrigin.USER.value
        if c.source_question_id:
            v.questions.add(c.source_question_id)
    return out


def _vocab_entry(v: _Vocab) -> VocabEntry:
    return VocabEntry(word=v.word, reading=v.reading, meaning_id=v.meaning_id, note_id=v.note_id,
                      question_count=len(v.questions), audio_count=len(v.audios), card_id=v.card_id, origin=v.origin)


def _match(q: str | None, *fields: str | None) -> bool:
    if not q:
        return True
    q = q.strip().lower()
    return any(q in (f or "").lower() for f in fields)


def list_vocabulary(db: Session, user: User, q: str | None, saved: bool | None, limit: int, offset: int) -> VocabList:
    vs = [v for v in _vocab_map(db, user).values()
          if _match(q, v.word, v.reading, v.meaning_id) and (saved is None or (v.card_id is not None) == saved)]
    vs.sort(key=lambda v: (-(len(v.questions) + len(v.audios)), v.word))
    return VocabList(items=[_vocab_entry(v) for v in vs[offset:offset + limit]], total=len(vs))


def _questions(db: Session, user: User, ids, limit: int = 50) -> list[LibQuestion]:
    ids = list(ids)[:500]
    if not ids:
        return []
    rows = db.execute(select(Question, MediaFolder.name).outerjoin(
        MediaFolder, (MediaFolder.id == Question.folder_id) & (MediaFolder.owner_id == user.id))
        .where(Question.id.in_(ids), visible_clause(user.id)).order_by(Question.created_at.desc()).limit(limit)).all()
    return [LibQuestion(id=q.id, code=q.code, category=q.category.value, stem_ja=q.stem_ja[:160], folder_name=fname)
            for q, fname in rows]


def vocabulary_detail(db: Session, user: User, word: str) -> VocabDetail:
    v = _vocab_map(db, user).get(word.strip())
    if v is None:
        raise HTTPException(404, detail={"code": "not_found", "message": "Kosakata tidak ditemukan di library"})
    audios = [LibAudio(id=i, title=t) for i, t in db.execute(
        select(MediaAsset.id, MediaAsset.title).where(MediaAsset.id.in_(list(v.audios) or [uuid.uuid4()]),
                                                      MediaAsset.owner_id == user.id))]
    return VocabDetail(**_vocab_entry(v).model_dump(), questions=_questions(db, user, v.questions), audios=audios)


# ------------------------------------------------------------------ kanji

def _question_texts(db: Session, user: User) -> dict[uuid.UUID, str]:
    texts: dict[uuid.UUID, list[str]] = {}
    for qid, *parts in db.execute(select(Question.id, Question.stem_ja, Question.prompt_ja, Question.passage_ja,
                                         Question.target_text).where(visible_clause(user.id))):
        texts[qid] = [p for p in parts if p]
    if texts:
        for qid, t in db.execute(select(QuestionOption.question_id, QuestionOption.text_ja)
                                 .join(Question, Question.id == QuestionOption.question_id)
                                 .where(visible_clause(user.id))):
            texts.setdefault(qid, []).append(t)
    return {k: "\n".join(v) for k, v in texts.items()}


def _kanji_index(db: Session, user: User) -> dict[str, set]:
    idx: dict[str, set] = {}
    for qid, text in _question_texts(db, user).items():
        for ch in set(KANJI_RE.findall(text)):
            idx.setdefault(ch, set()).add(qid)
    return idx


def _kanji_info(db: Session, user: User) -> dict[str, dict]:
    info: dict[str, dict] = {}
    for k in db.scalars(select(Kanji)):
        info[k.character] = {"onyomi": list(k.onyomi or []), "kunyomi": list(k.kunyomi or []),
                             "meaning_id": k.meaning_id, "words": [], "origin": "reference"}
    for (content,) in db.execute(
            select(QuestionExplanation.content).join(Question, Question.id == QuestionExplanation.question_id)
            .where(visible_clause(user.id), QuestionExplanation.kind == ExplanationKind.KANJI).limit(MAX_EXPL_ROWS)):
        for it in (content or {}).get("items", []) if isinstance(content, dict) else []:
            ch = _clean(it.get("character")) if isinstance(it, dict) else ""
            if len(ch) != 1:
                continue
            cur = info.setdefault(ch, {"onyomi": [], "kunyomi": [], "meaning_id": None, "words": [],
                                       "origin": ContentOrigin.AI_GENERATED.value})
            if not cur["meaning_id"]:
                cur["meaning_id"] = _clean(it.get("meaning_id")) or None
            for key in ("onyomi", "kunyomi", "words"):
                for r in it.get(key) or []:
                    if r and r not in cur[key] and len(cur[key]) < 12:
                        cur[key].append(r)
    for c in db.scalars(select(StudyCard).where(StudyCard.user_id == user.id, StudyCard.kind == StudyCardKind.KANJI)):
        ch = c.term.strip()
        if len(ch) != 1:
            continue
        cur = info.setdefault(ch, {"onyomi": [], "kunyomi": [], "meaning_id": None, "words": [], "origin": c.origin.value})
        cur["card_id"] = c.id
        d = c.details or {}
        if c.origin == ContentOrigin.USER or not cur["meaning_id"]:
            cur["meaning_id"] = c.meaning_id
            cur["onyomi"] = list(d.get("onyomi") or cur["onyomi"])
            cur["kunyomi"] = list(d.get("kunyomi") or cur["kunyomi"])
            cur["origin"] = c.origin.value
    return info


def _kanji_entry(ch: str, qids: set, inf: dict | None) -> KanjiEntry:
    inf = inf or {}
    return KanjiEntry(character=ch, onyomi=inf.get("onyomi", []), kunyomi=inf.get("kunyomi", []),
                      meaning_id=inf.get("meaning_id"), question_count=len(qids), card_id=inf.get("card_id"),
                      origin=inf.get("origin"))


def list_kanji(db: Session, user: User, q: str | None, with_info: bool, limit: int, offset: int) -> KanjiList:
    idx, info = _kanji_index(db, user), _kanji_info(db, user)
    # Kanji yang punya kartu tetap tampil walau belum muncul di soal mana pun
    chars = set(idx) | {c for c, i in info.items() if i.get("card_id")}
    entries = [_kanji_entry(c, idx.get(c, set()), info.get(c)) for c in chars]
    n_info = sum(1 for e in entries if e.meaning_id)
    entries = [e for e in entries if (not with_info or e.meaning_id)
               and _match(q, e.character, e.meaning_id, " ".join(e.onyomi + e.kunyomi))]
    entries.sort(key=lambda e: (-e.question_count, e.meaning_id is None, e.character))
    return KanjiList(items=entries[offset:offset + limit], total=len(entries), with_info=n_info)


def kanji_detail(db: Session, user: User, ch: str) -> KanjiDetail:
    ch = ch.strip()
    if len(ch) != 1 or not KANJI_RE.match(ch):
        raise HTTPException(422, detail={"code": "not_kanji", "message": "Masukkan satu karakter kanji"})
    qids = _kanji_index(db, user).get(ch, set())
    inf = _kanji_info(db, user).get(ch)
    if not qids and not inf:
        raise HTTPException(404, detail={"code": "not_found", "message": "Kanji ini belum ada di soal maupun kartu kamu"})
    vocab = sorted((v for v in _vocab_map(db, user).values() if ch in v.word),
                   key=lambda v: (-(len(v.questions) + len(v.audios)), v.word))[:40]
    return KanjiDetail(**_kanji_entry(ch, qids, inf).model_dump(), words=(inf or {}).get("words", []),
                       vocabulary=[_vocab_entry(v) for v in vocab], questions=_questions(db, user, qids))
