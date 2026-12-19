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
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Kanji, KanjiNote, MediaAsset, MediaFolder, Question, QuestionExplanation, QuestionOption, StudyCard, User
from app.models.enums import ContentOrigin, ExplanationKind, MediaKind, StudyCardKind
from app.schemas.library import (
    KanjiDetail, KanjiEntry, KanjiList, KanjiNoteOut, LibAudio, LibQuestion, VocabDetail, VocabEntry, VocabList,
)
from app.services import collection_service, furigana, kanji_ref, vocab_ref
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
    status: str | None = None
    pos: str | None = None
    jlpt: int | None = None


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
        v.status = c.status.value
        d = c.details or {}
        v.pos, v.jlpt = d.get("pos") or None, d.get("jlpt")
        if c.origin == ContentOrigin.USER:  # isi yang sudah dicek user menang
            v.reading, v.meaning_id, v.origin = c.reading or v.reading, c.meaning_id, ContentOrigin.USER.value
        if c.source_question_id:
            v.questions.add(c.source_question_id)
    return out


def _dict_fill(v: _Vocab) -> None:
    """Kelas kata dan level JLPT dari JMdict bila kartu belum punya. Homograf dicocokkan lewat bacaan."""
    if v.pos and v.jlpt:
        return
    e = vocab_ref.best(v.word, v.reading) if v.reading else vocab_ref.best(v.word)
    if e:
        v.pos = v.pos or (e["p"][0] if e["p"] else None)
        v.jlpt = v.jlpt or e.get("j")


def _vocab_entry(v: _Vocab) -> VocabEntry:
    return VocabEntry(word=v.word, reading=v.reading, meaning_id=v.meaning_id, note_id=v.note_id,
                      question_count=len(v.questions), audio_count=len(v.audios), card_id=v.card_id, origin=v.origin,
                      status=v.status, pos=v.pos, jlpt=v.jlpt)


def _match(q: str | None, *fields: str | None) -> bool:
    if not q:
        return True
    q = q.strip().lower()
    return any(q in (f or "").lower() for f in fields)


def list_vocabulary(db: Session, user: User, q: str | None, saved: bool | None, limit: int, offset: int,
                    status: str | None = None, pos: str | None = None, jlpt: int | None = None,
                    sort: str = "frequent") -> VocabList:
    vs = [v for v in _vocab_map(db, user).values()
          if _match(q, v.word, v.reading, v.meaning_id) and (saved is None or (v.card_id is not None) == saved)
          and (status is None or v.status == status)]
    for v in vs:
        _dict_fill(v)
    if pos:
        group = {"verb": {"verb", "suru-verb"}, "adjective": {"i-adj", "na-adj", "no-adj"}}.get(pos, {pos})
        vs = [v for v in vs if v.pos in group]
    if jlpt:
        vs = [v for v in vs if v.jlpt == jlpt]
    if sort == "recent":
        order = _card_created(db, user)
        vs.sort(key=lambda v: (order.get(v.card_id, 0) if v.card_id else 0), reverse=True)
    else:
        vs.sort(key=lambda v: (-(len(v.questions) + len(v.audios)), v.word))
    return VocabList(items=[_vocab_entry(v) for v in vs[offset:offset + limit]], total=len(vs))


def _card_created(db: Session, user: User) -> dict:
    return {i: t.timestamp() for i, t in db.execute(select(StudyCard.id, StudyCard.created_at).where(StudyCard.user_id == user.id))}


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
    _dict_fill(v)
    e = vocab_ref.best(v.word, v.reading) if v.reading else vocab_ref.best(v.word)
    card = db.get(StudyCard, v.card_id) if v.card_id else None
    return VocabDetail(**_vocab_entry(v).model_dump(), questions=_questions(db, user, v.questions), audios=audios,
                       meanings_en=(e or {}).get("g", []), pos_label=vocab_ref.POS_LABEL.get(v.pos) if v.pos else None,
                       collection=collection_service.collection_for(db, user, card))


# ------------------------------------------------------------------ kanji

def _question_texts(db: Session, user: User) -> dict[uuid.UUID, str]:
    texts: dict[uuid.UUID, list[str]] = {}
    from app.models import ReadingPassage
    passage = func.coalesce(ReadingPassage.passage_text, Question.passage_ja)   # bacaan bersama atau milik soal
    for qid, *parts in db.execute(select(Question.id, Question.stem_ja, Question.prompt_ja, passage,
                                         Question.target_text)
                                  .outerjoin(ReadingPassage, ReadingPassage.id == Question.passage_id)
                                  .where(visible_clause(user.id))):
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


def _kata(s: str) -> str:
    return "".join(chr(ord(c) + 0x60) if "ぁ" <= c <= "ゖ" else c for c in s)


def _kanji_info(db: Session, user: User) -> dict[str, dict]:
    """Info kanji dari AI/kartu user. Arti Indonesia hanya dari sini (referensi terbuka hanya punya arti Inggris)."""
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
    for ch, content in db.execute(select(KanjiNote.character, KanjiNote.content).where(KanjiNote.user_id == user.id)):
        cur = info.setdefault(ch, {"onyomi": [], "kunyomi": [], "meaning_id": None, "words": [],
                                   "origin": ContentOrigin.AI_GENERATED.value})
        if not cur["meaning_id"] and isinstance(content, dict):
            cur["meaning_id"] = _clean(content.get("meaning_id")) or None
    for c in db.scalars(select(StudyCard).where(StudyCard.user_id == user.id, StudyCard.kind == StudyCardKind.KANJI)):
        ch = c.term.strip()
        if len(ch) != 1:
            continue
        cur = info.setdefault(ch, {"onyomi": [], "kunyomi": [], "meaning_id": None, "words": [], "origin": c.origin.value})
        cur["card_id"] = c.id
        cur["status"] = c.status.value
        d = c.details or {}
        if c.origin == ContentOrigin.USER or not cur["meaning_id"]:
            cur["meaning_id"] = c.meaning_id
            cur["onyomi"] = list(d.get("onyomi") or cur["onyomi"])
            cur["kunyomi"] = list(d.get("kunyomi") or cur["kunyomi"])
            cur["origin"] = c.origin.value
    return info


def _kanji_entry(ch: str, qids: set, inf: dict | None) -> KanjiEntry:
    inf = inf or {}
    ref = kanji_ref.get(ch) or {}
    on = inf.get("onyomi") or [_kata(r) for r in ref.get("on", [])]
    kun = inf.get("kunyomi") or list(ref.get("kun", []))
    return KanjiEntry(character=ch, onyomi=on, kunyomi=kun, meaning_id=inf.get("meaning_id"),
                      meaning_en=", ".join(ref.get("en", [])[:4]) or None, jlpt=ref.get("j"), strokes=ref.get("s"),
                      frequency=ref.get("f"), question_count=len(qids), card_id=inf.get("card_id"),
                      origin=inf.get("origin"), status=inf.get("status"))


def list_kanji(db: Session, user: User, q: str | None, with_info: bool, limit: int, offset: int,
               status: str | None = None, sort: str = "frequent") -> KanjiList:
    idx, info = _kanji_index(db, user), _kanji_info(db, user)
    # Kanji yang punya kartu tetap tampil walau belum muncul di soal mana pun
    chars = set(idx) | {c for c, i in info.items() if i.get("card_id")}
    hits: set[str] = set()
    if q and q.strip():
        qs = q.strip()
        hits = set(kanji_ref.search(qs)) | {c for c in qs if KANJI_RE.match(c)}
        chars |= hits
    entries = [_kanji_entry(c, idx.get(c, set()), info.get(c)) for c in chars]
    n_info = sum(1 for e in entries if e.meaning_id)
    if q and q.strip():
        entries = [e for e in entries if e.character in hits
                   or _match(q, e.character, e.meaning_id, e.meaning_en, " ".join(e.onyomi + e.kunyomi))]
    if with_info:
        entries = [e for e in entries if e.meaning_id]
    if status:
        entries = [e for e in entries if e.status == status]
    entries.sort(key=lambda e: (-e.question_count, e.frequency or 9999, e.character))
    if sort == "recent":
        order = _card_created(db, user)
        entries.sort(key=lambda e: order.get(e.card_id, 0) if e.card_id else 0, reverse=True)
    return KanjiList(items=entries[offset:offset + limit], total=len(entries), with_info=n_info,
                     attribution=kanji_ref.ATTRIBUTION)


def _note_out(n: KanjiNote | None) -> KanjiNoteOut | None:
    if n is None:
        return None
    c = n.content or {}
    examples = [{**ex, "tokens": furigana.tokens(ex.get("ja"))} for ex in c.get("examples", []) if ex.get("ja")]
    return KanjiNoteOut(explanation_id=c.get("explanation_id"), meaning_id=c.get("meaning_id"), examples=examples,
                        synonyms=c.get("synonyms", []), antonyms=c.get("antonyms", []),
                        related_kanji=c.get("related_kanji", []), tips=c.get("tips", []), origin=n.origin.value,
                        llm_model=n.llm_model, updated_at=n.updated_at)


def kanji_detail(db: Session, user: User, ch: str) -> KanjiDetail:
    ch = ch.strip()
    if len(ch) != 1 or not KANJI_RE.match(ch):
        raise HTTPException(422, detail={"code": "not_kanji", "message": "Masukkan satu karakter kanji"})
    qids = _kanji_index(db, user).get(ch, set())
    inf = _kanji_info(db, user).get(ch)
    ref = kanji_ref.get(ch)
    if not qids and not inf and not ref:
        raise HTTPException(404, detail={"code": "not_found", "message": "Kanji ini belum ada di soal, kartu, maupun data referensi"})
    vocab = sorted((v for v in _vocab_map(db, user).values() if ch in v.word),
                   key=lambda v: (-(len(v.questions) + len(v.audios)), v.word))[:40]
    note = db.scalar(select(KanjiNote).where(KanjiNote.user_id == user.id, KanjiNote.character == ch))
    entry = _kanji_entry(ch, qids, inf)
    if entry.meaning_id is None and note and isinstance(note.content, dict):
        entry.meaning_id = note.content.get("meaning_id")
    ref = ref or {}
    rad = None
    if ref.get("r"):
        rad = {"number": ref["r"], "character": ref.get("rc"), "name_en": ref.get("rn")}
    same = [{"character": c, "meaning_en": ", ".join((kanji_ref.get(c) or {}).get("en", [])[:2])}
            for c in kanji_ref.same_radical(ch)]
    return KanjiDetail(
        **entry.model_dump(), words=(inf or {}).get("words", []), vocabulary=[_vocab_entry(v) for v in vocab],
        questions=_questions(db, user, qids), grade=ref.get("g"), radical=rad,
        meanings_en=ref.get("en", []), kunyomi_plain=[kanji_ref.strip_kun(k) for k in ref.get("kun", [])],
        common_words=[{"word": w[0], "reading": w[1], "meaning_en": w[2]} for w in ref.get("w", [])],
        same_radical=same, note=_note_out(note), attribution=kanji_ref.ATTRIBUTION, has_reference=bool(ref),
        collection=collection_service.collection_for(db, user, db.get(StudyCard, entry.card_id) if entry.card_id else None))


def explain_kanji(db: Session, user: User, ch: str) -> KanjiDetail:
    from app.ai.kanji_study import KANJI_PROMPT_VERSION, KANJI_SYSTEM, KanjiStudy, kanji_block
    from app.services.ai_service import _call
    ch = ch.strip()
    if len(ch) != 1 or not KANJI_RE.match(ch):
        raise HTTPException(422, detail={"code": "not_kanji", "message": "Masukkan satu karakter kanji"})
    words = [v.word for v in _vocab_map(db, user).values() if ch in v.word]
    res, usage = _call(db, user, system=KANJI_SYSTEM, content=kanji_block(ch, kanji_ref.get(ch), words),
                       schema=KanjiStudy, prompt_version=KANJI_PROMPT_VERSION, purpose="kanji")
    content = res.model_dump()
    content["examples"] = [e for e in content["examples"] if ch in e["ja"]][:5]
    content["related_kanji"] = [r for r in content["related_kanji"]
                                if len(r["character"]) == 1 and r["character"] != ch][:5]
    note = db.scalar(select(KanjiNote).where(KanjiNote.user_id == user.id, KanjiNote.character == ch))
    if note is None:
        note = KanjiNote(user_id=user.id, character=ch, content=content, origin=ContentOrigin.AI_GENERATED)
        db.add(note)
    else:
        note.content, note.origin = content, ContentOrigin.AI_GENERATED
    note.llm_model, note.prompt_version = usage.model, KANJI_PROMPT_VERSION
    db.flush()
    return kanji_detail(db, user, ch)
