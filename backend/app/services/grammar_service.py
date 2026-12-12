"""Grammar Library: daftar per level N5-N1, detail, tambah/edit manual, AI Assist, status belajar per user.

Visibilitas: pola sistem (owner_id NULL) terlihat semua user dan hanya bisa dibaca. Pola milik user
(import/manual) hanya terlihat dan bisa diedit pemiliknya. Status, favorit, catatan, contoh dan sumber
tambahan untuk pola sistem disimpan di grammar_user_states.
"""
import logging
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import Text, and_, cast, func, or_, select
from sqlalchemy.orm import Session

from app.ai.grammar_study import ENRICH_SYSTEM, GRAMMAR_ENRICH_VERSION, GrammarEnrichment, enrich_prompt
from app.models import Document, GrammarPattern, GrammarRelation, GrammarUserState, Question, User
from app.models.content import question_grammar
from app.models.enums import CollectionStatus, ContentOrigin, GrammarLevelSource, VerificationStatus
from app.schemas.grammar import (
    DRAFT_FIELDS, DRAFT_TEXT_FIELDS, AssistIn, AssistOut, ExampleOut, FacetDoc, GrammarCreateIn, GrammarDetail,
    GrammarDraft, GrammarFacets, GrammarItem, GrammarPatchIn, LevelSummary, RelatedOut, SourceOut, StateIn, StateOut,
)
from app.services import audit
from app.services.grammar_norm import display, normalize
from app.services.question_service import _escape_like
from app.services.question_service import visible_clause as question_visible
from app.services.romaji import to_romaji

log = logging.getLogger("app.grammar")
RECENT_DAYS = 7
REVIEW_THRESHOLD = 0.75


def _err(status: int, code: str, message: str, **extra) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message, **extra})


def visible(user: User):
    return or_(GrammarPattern.owner_id.is_(None), GrammarPattern.owner_id == user.id)


def get_visible(db: Session, user: User, gid: uuid.UUID) -> GrammarPattern:
    g = db.get(GrammarPattern, gid)
    if g is None or (g.owner_id is not None and g.owner_id != user.id):
        raise _err(404, "not_found", "Pola grammar tidak ditemukan")
    return g


def own_pattern(db: Session, user: User, gid: uuid.UUID) -> GrammarPattern:
    g = get_visible(db, user, gid)
    if g.owner_id != user.id:
        raise _err(403, "not_editable", "Pola contoh sistem tidak bisa diedit. Tambahkan catatan atau contoh pribadi saja.")
    return g


def find_duplicate(db: Session, user: User, pattern: str, exclude: uuid.UUID | None = None) -> GrammarPattern | None:
    """Pola milik user didahulukan, lalu pola sistem."""
    norm = normalize(pattern)
    stmt = select(GrammarPattern).where(visible(user), GrammarPattern.normalized == norm)
    if exclude:
        stmt = stmt.where(GrammarPattern.id != exclude)
    rows = list(db.scalars(stmt))
    rows.sort(key=lambda g: 0 if g.owner_id == user.id else 1)
    return rows[0] if rows else None


# ------------------------------------------------------------------ contoh kalimat & draft

def example_reading(ja: str) -> str | None:
    try:
        from app.services import furigana
        return furigana.reading_of(ja)
    except Exception:  # noqa: BLE001 - analisis gagal tidak boleh menggagalkan penyimpanan
        return None


def store_examples(examples) -> list[dict]:
    out, seen = [], set()
    for e in examples:
        d = e.model_dump() if hasattr(e, "model_dump") else dict(e)
        ja = (d.get("ja") or "").strip()
        if not ja or ja in seen:
            continue
        seen.add(ja)
        out.append({"ja": ja, "reading": example_reading(ja), "id": d.get("id") or "", "en": d.get("en") or "",
                    "origin": d.get("origin") or "user", "translation_origin": d.get("translation_origin"),
                    "reading_origin": "analyzer"})
    return out


def draft_from(found: dict | None, enriched: dict | None, engine: str = "ai") -> tuple[GrammarDraft, dict[str, str]]:
    """Gabungkan isi dari dokumen (tahap 1) dan pengayaan AI (tahap 2) menjadi draft + asal tiap kolom."""
    f, e = found or {}, enriched or {}
    origin: dict[str, str] = {}
    vals: dict = {"pattern": display(f.get("pattern") or e.get("key") or "")}
    origin["pattern"] = "source" if f else "ai_generated"
    reading = (f.get("reading") or e.get("reading") or "").strip()
    vals["reading"] = reading
    if reading:
        origin["reading"] = "analyzer" if engine == "rule" else "ai_generated"
        vals["romaji"] = to_romaji(reading)
        origin["romaji"] = "analyzer"
    src_map = {"meaning_id": "meaning_source", "explanation_id": "explanation_source", "formation": "formation_source"}
    for field in DRAFT_TEXT_FIELDS:
        if field in ("reading", "romaji"):
            continue
        ai_val = (e.get(field) or "").strip() if isinstance(e.get(field), str) else ""
        src_val = (f.get(src_map.get(field, ""), "") or "").strip() if field in src_map else ""
        if field == "formation" and src_val:
            vals[field], origin[field] = src_val, "source"
        elif ai_val:
            vals[field], origin[field] = ai_val, "ai_generated"
        elif src_val:
            vals[field], origin[field] = src_val, "source"
    sim = [s for s in e.get("similar", []) if s.get("pattern")]
    if sim:
        vals["similar"], origin["similar"] = sim[:5], "ai_generated"
    ai_ex = {x["ja"].strip(): x for x in e.get("examples", []) if x.get("ja")}
    examples: list[dict] = []
    for x in f.get("examples", []):
        ja = (x.get("ja") or "").strip()
        if not ja:
            continue
        tr = (x.get("translation") or "").strip()
        ai = ai_ex.pop(ja, None)
        examples.append({"ja": ja, "id": tr or (ai or {}).get("id", ""), "en": (ai or {}).get("en", ""),
                         "origin": "source", "translation_origin": "source" if tr else ("ai_generated" if ai else None)})
    for ja, x in ai_ex.items():
        if len(examples) >= max(3, len(f.get("examples", []))):
            break
        examples.append({"ja": ja, "id": x.get("id", ""), "en": x.get("en", ""), "origin": "ai_generated",
                         "translation_origin": "ai_generated"})
    vals["examples"] = examples
    if examples:
        origin["examples"] = "source" if all(x["origin"] == "source" for x in examples) else (
            "ai_generated" if all(x["origin"] == "ai_generated" for x in examples) else "mixed")
    return GrammarDraft.model_validate(_clip(vals)), origin


def _clip(vals: dict) -> dict:
    """Potong teks AI yang terlalu panjang supaya lolos validasi skema (bukan menolak seluruh kandidat)."""
    limits = {name: f.metadata for name, f in GrammarDraft.model_fields.items()}
    out = dict(vals)
    for k, v in vals.items():
        if isinstance(v, str):
            mx = next((m.max_length for m in limits.get(k, []) if hasattr(m, "max_length")), None)
            if mx:
                out[k] = v[:mx]
    for x in out.get("examples", []):
        x["ja"] = x["ja"][:400]
        x["id"] = (x.get("id") or "")[:600]
        x["en"] = (x.get("en") or "")[:600]
    out["examples"] = out.get("examples", [])[:20]
    out["similar"] = [{"pattern": s["pattern"][:64], "difference_id": (s.get("difference_id") or "")[:600]}
                      for s in out.get("similar", [])][:10]
    return out


def origins_for(draft: GrammarDraft, ai_fields: list[str] | None = None, base: dict[str, str] | None = None,
                auto: GrammarDraft | None = None) -> dict[str, str]:
    """Asal kolom: kolom yang sama dengan versi otomatis mewarisi asalnya, yang diubah user menjadi 'user'."""
    ai = set(ai_fields or [])
    base = base or {}
    out: dict[str, str] = {}
    for field in DRAFT_FIELDS:
        val = getattr(draft, field)
        if not val:
            continue
        if auto is not None and getattr(auto, field) == val and field in base:
            out[field] = base[field]
        elif field in ai:
            out[field] = "ai_generated"
        else:
            out[field] = "user"
    if draft.romaji and "romaji" not in ai and (auto is None or auto.romaji == draft.romaji):
        out["romaji"] = base.get("romaji", "analyzer") if draft.romaji == to_romaji(draft.reading or "") else out.get("romaji", "user")
    return out


def apply_draft(g: GrammarPattern, draft: GrammarDraft) -> None:
    g.pattern = display(draft.pattern)
    g.normalized = normalize(draft.pattern)
    g.reading = draft.reading or g.reading or ""
    g.romaji = draft.romaji or (to_romaji(draft.reading) if draft.reading else None)
    for field in DRAFT_TEXT_FIELDS:
        if field in ("reading", "romaji"):
            continue
        val = getattr(draft, field) or None
        if field in ("meaning_id", "formation"):
            val = val or ""
        setattr(g, field, val)
    g.similar = [s.model_dump() for s in draft.similar]
    g.examples = store_examples(draft.examples)


# ------------------------------------------------------------------ list / facets

def _state_out(st: GrammarUserState | None) -> StateOut:
    if st is None:
        return StateOut()
    return StateOut(status=st.status, favorite=st.favorite, note=st.note, last_studied_at=st.last_studied_at)


def _question_counts(db: Session, user: User, ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    if not ids:
        return {}
    rows = db.execute(select(question_grammar.c.grammar_id, func.count())
                      .join(Question, Question.id == question_grammar.c.question_id)
                      .where(question_grammar.c.grammar_id.in_(ids), question_visible(user.id))
                      .group_by(question_grammar.c.grammar_id)).all()
    return {gid: n for gid, n in rows}


def item_out(g: GrammarPattern, st: GrammarUserState | None, user: User, qcount: int = 0) -> GrammarItem:
    return GrammarItem(
        id=g.id, code=g.code, pattern=g.pattern, reading=g.reading, romaji=g.romaji, category=g.category,
        meaning_id=g.meaning_id, meaning_en=g.meaning_en, jlpt_level=g.jlpt_level, level_source=g.level_source,
        level_confidence=g.level_confidence, level_needs_review=g.level_needs_review, difficulty=g.difficulty,
        owned=g.owner_id == user.id, origin=g.origin, verification_status=g.verification_status,
        source_document_id=g.source_document_id, created_at=g.created_at, question_count=qcount, state=_state_out(st))


def list_grammar(db: Session, user: User, *, level: int | None = None, q: str | None = None, category: str | None = None,
                 status: CollectionStatus | None = None, favorite: bool | None = None, recent: bool = False,
                 source_document_id: uuid.UUID | None = None, difficulty: int | None = None,
                 needs_review: bool | None = None, owned: bool | None = None, sort: str = "level",
                 limit: int = 1000) -> list[GrammarItem]:
    st = GrammarUserState
    stmt = (select(GrammarPattern, st).outerjoin(st, and_(st.grammar_id == GrammarPattern.id, st.user_id == user.id))
            .where(visible(user)))
    if level:
        stmt = stmt.where(GrammarPattern.jlpt_level == level)
    if q and q.strip():
        raw = q.strip()
        pat = f"%{_escape_like(raw)}%"
        npat = f"%{_escape_like(normalize(raw))}%"
        stmt = stmt.where(or_(
            GrammarPattern.pattern.ilike(pat, escape="\\"), GrammarPattern.normalized.ilike(npat, escape="\\"),
            GrammarPattern.reading.ilike(pat, escape="\\"), GrammarPattern.romaji.ilike(pat, escape="\\"),
            func.replace(GrammarPattern.romaji, " ", "").ilike(f"%{_escape_like(raw.replace(' ', ''))}%", escape="\\"),
            GrammarPattern.meaning_id.ilike(pat, escape="\\"), GrammarPattern.meaning_en.ilike(pat, escape="\\"),
            cast(GrammarPattern.examples, Text).ilike(pat, escape="\\"),
            GrammarPattern.category.ilike(pat, escape="\\"),
        ))
    if category:
        stmt = stmt.where(GrammarPattern.category == category)
    if status is not None:
        stmt = stmt.where(or_(st.status.is_(None), st.status == status) if status == CollectionStatus.NEW else st.status == status)
    if favorite:
        stmt = stmt.where(st.favorite.is_(True))
    if recent:  # baru ditambahkan user (import/manual), bukan data contoh bawaan
        stmt = stmt.where(GrammarPattern.created_at >= datetime.now(UTC) - timedelta(days=RECENT_DAYS),
                          GrammarPattern.owner_id == user.id)
    if source_document_id:
        stmt = stmt.where(GrammarPattern.source_document_id == source_document_id)
    if difficulty:
        stmt = stmt.where(GrammarPattern.difficulty == difficulty)
    if needs_review is not None:
        stmt = stmt.where(GrammarPattern.level_needs_review.is_(needs_review))
    if owned is not None:
        stmt = stmt.where(GrammarPattern.owner_id.is_not(None) if owned else GrammarPattern.owner_id.is_(None))
    order = {
        "recent": [GrammarPattern.created_at.desc()],
        "studied": [st.last_studied_at.desc().nulls_last(), GrammarPattern.reading],
        "pattern": [GrammarPattern.reading],
    }.get(sort, [GrammarPattern.jlpt_level.desc(), GrammarPattern.reading])
    rows = db.execute(stmt.order_by(*order, GrammarPattern.id).limit(limit)).all()
    counts = _question_counts(db, user, [g.id for g, _ in rows])
    return [item_out(g, s, user, counts.get(g.id, 0)) for g, s in rows]


def facets(db: Session, user: User) -> GrammarFacets:
    st = GrammarUserState
    rows = db.execute(select(GrammarPattern.jlpt_level, GrammarPattern.created_at, GrammarPattern.level_needs_review,
                             GrammarPattern.category, GrammarPattern.source_document_id, st.status, st.favorite,
                             GrammarPattern.owner_id)
                      .outerjoin(st, and_(st.grammar_id == GrammarPattern.id, st.user_id == user.id))
                      .where(visible(user))).all()
    cutoff = datetime.now(UTC) - timedelta(days=RECENT_DAYS)
    levels = []
    for lv in (0, 5, 4, 3, 2, 1):
        sel = [r for r in rows if lv == 0 or r[0] == lv]
        total = len(sel)
        mastered = sum(1 for r in sel if r[5] == CollectionStatus.MASTERED)
        levels.append(LevelSummary(
            level=lv, total=total, mastered=mastered,
            familiar=sum(1 for r in sel if r[5] == CollectionStatus.FAMILIAR),
            learning=sum(1 for r in sel if r[5] == CollectionStatus.LEARNING),
            recent=sum(1 for r in sel if r[1] >= cutoff and r[7] is not None), needs_review=sum(1 for r in sel if r[2]),
            favorite=sum(1 for r in sel if r[6]), progress_pct=round(mastered * 100 / total) if total else 0))
    cats = sorted({r[3] for r in rows if r[3]})
    doc_counts: dict[uuid.UUID, int] = {}
    for r in rows:
        if r[4]:
            doc_counts[r[4]] = doc_counts.get(r[4], 0) + 1
    docs = []
    if doc_counts:
        names = dict(db.execute(select(Document.id, Document.original_filename).where(
            Document.id.in_(list(doc_counts)), Document.owner_id == user.id)).all())
        docs = [FacetDoc(id=d, filename=names[d], count=n) for d, n in doc_counts.items() if d in names]
    return GrammarFacets(levels=levels, categories=cats, documents=sorted(docs, key=lambda d: d.filename))


# ------------------------------------------------------------------ detail

def _state(db: Session, user: User, gid: uuid.UUID, create: bool = False) -> GrammarUserState | None:
    st = db.get(GrammarUserState, (user.id, gid))
    if st is None and create:
        st = GrammarUserState(user_id=user.id, grammar_id=gid, status=CollectionStatus.NEW, favorite=False,
                              extra_examples=[], extra_sources=[])
        db.add(st)
        db.flush()
    return st


def _tokens(ja: str) -> list[dict]:
    try:
        from app.services import furigana
        return furigana.tokens(ja)
    except Exception:  # noqa: BLE001
        return []


def detail(db: Session, user: User, gid: uuid.UUID) -> GrammarDetail:
    g = get_visible(db, user, gid)
    st = _state(db, user, g.id)
    examples = []
    for x, personal in [(x, False) for x in (g.examples or [])] + [(x, True) for x in ((st.extra_examples if st else []) or [])]:
        toks = _tokens(x["ja"])
        from app.services.furigana import reading_text
        examples.append(ExampleOut(ja=x["ja"], reading=x.get("reading") or (reading_text(toks) if toks else None), tokens=toks,
                                   id=x.get("id") or "", en=x.get("en") or "", origin=x.get("origin") or "user",
                                   translation_origin=x.get("translation_origin"), personal=personal))
    related: list[RelatedOut] = []
    seen: set[uuid.UUID] = {g.id}
    rels = db.execute(select(GrammarRelation, GrammarPattern).join(GrammarPattern, GrammarPattern.id == GrammarRelation.to_grammar_id)
                      .where(GrammarRelation.from_grammar_id == g.id, visible(user))).all()
    rels += db.execute(select(GrammarRelation, GrammarPattern).join(GrammarPattern, GrammarPattern.id == GrammarRelation.from_grammar_id)
                       .where(GrammarRelation.to_grammar_id == g.id, visible(user))).all()
    for r, o in rels:
        if o.id in seen:
            continue
        seen.add(o.id)
        related.append(RelatedOut(id=o.id, pattern=o.pattern, reading=o.reading, romaji=o.romaji, meaning_id=o.meaning_id,
                                  jlpt_level=o.jlpt_level, relation_type=r.relation_type, note_id=r.note_id))
    for s in g.similar or []:
        o = find_duplicate(db, user, s.get("pattern", ""))
        if o is not None and o.id in seen:
            continue
        if o is not None:
            seen.add(o.id)
        related.append(RelatedOut(id=o.id if o else None, pattern=o.pattern if o else s.get("pattern", ""),
                                  reading=o.reading if o else None, romaji=o.romaji if o else None,
                                  meaning_id=o.meaning_id if o else None, jlpt_level=o.jlpt_level if o else None,
                                  relation_type="similar", note_id=s.get("difference_id") or None))
    sources = [SourceOut(**{k: x.get(k) for k in ("document_id", "filename", "page", "section", "excerpt")})
               for x in (g.sources or []) if x.get("filename")]
    sources += [SourceOut(**{k: x.get(k) for k in ("document_id", "filename", "page", "section", "excerpt")}, personal=True)
                for x in ((st.extra_sources if st else []) or []) if x.get("filename")]
    base = item_out(g, st, user, _question_counts(db, user, [g.id]).get(g.id, 0))
    return GrammarDetail(
        **base.model_dump(), explanation_id=g.explanation_id, explanation_en=g.explanation_en, formation=g.formation,
        connections=g.connections, usage_notes=g.usage_notes, nuance=g.nuance, formality=g.formality,
        common_mistakes=g.common_mistakes, exam_tips=g.exam_tips, examples=examples,
        similar=[s for s in (g.similar or []) if s.get("pattern")], related=related, sources=sources,
        field_origin=dict(g.field_origin or {}), editable=g.owner_id == user.id)


# ------------------------------------------------------------------ tulis

def create(db: Session, user: User, body: GrammarCreateIn) -> GrammarPattern:
    dup = find_duplicate(db, user, body.pattern)
    if dup is not None:
        where = "library kamu" if dup.owner_id == user.id else "library contoh"
        raise _err(409, "duplicate", f"Pola {dup.pattern} sudah ada di {where} (N{dup.jlpt_level}).", existing_id=str(dup.id))
    if not normalize(body.pattern):
        raise _err(422, "invalid_pattern", "Pola tidak boleh kosong")
    ai = [f for f in body.ai_fields if f in DRAFT_FIELDS or f == "romaji"]
    g = GrammarPattern(owner_id=user.id, jlpt_level=body.jlpt_level, difficulty=body.difficulty,
                       level_source=GrammarLevelSource.USER, level_confidence=None, level_needs_review=False,
                       origin=ContentOrigin.AI_GENERATED if ai else ContentOrigin.USER,
                       verification_status=VerificationStatus.NEEDS_REVIEW if ai else VerificationStatus.UNVERIFIED,
                       sources=[], meaning_id="", formation="", reading="")
    apply_draft(g, body)
    g.field_origin = origins_for(body, ai)
    db.add(g)
    db.flush()
    if body.note:
        _state(db, user, g.id, create=True).note = body.note
    audit.record(db, "grammar.created", user.id, "grammar_pattern", str(g.id), meta={"ai_fields": len(ai)})
    return g


def update(db: Session, user: User, gid: uuid.UUID, body: GrammarPatchIn) -> GrammarPattern:
    g = own_pattern(db, user, gid)
    dup = find_duplicate(db, user, body.pattern, exclude=g.id)
    if dup is not None and dup.owner_id == user.id:
        raise _err(409, "duplicate", f"Pola {dup.pattern} sudah ada di library kamu.", existing_id=str(dup.id))
    before = GrammarDraft.model_validate(snapshot(g))
    apply_draft(g, body)
    fo = dict(g.field_origin or {})
    ai = set(body.ai_fields)
    for field in DRAFT_FIELDS:
        new, old = getattr(body, field), getattr(before, field)
        if new != old:
            if new:
                fo[field] = "ai_generated" if field in ai else "user"
            else:
                fo.pop(field, None)
    if body.reading != before.reading and g.romaji == to_romaji(g.reading or ""):
        fo["romaji"] = "analyzer"
    g.field_origin = fo
    if body.jlpt_level and body.jlpt_level != g.jlpt_level:
        set_level(g, body.jlpt_level)
    if body.difficulty is not None:
        g.difficulty = body.difficulty
    db.flush()
    return g


def set_level(g: GrammarPattern, level: int) -> None:
    g.jlpt_level = level
    g.level_source = GrammarLevelSource.USER
    g.level_confidence = None
    g.level_needs_review = False


def snapshot(g: GrammarPattern) -> dict:
    d = {f: getattr(g, f) or "" for f in DRAFT_TEXT_FIELDS}
    d["pattern"] = g.pattern
    d["similar"] = list(g.similar or [])
    d["examples"] = [{k: x.get(k) for k in ("ja", "id", "en", "origin", "translation_origin") if x.get(k) is not None}
                     for x in (g.examples or [])]
    return d


def delete(db: Session, user: User, gid: uuid.UUID) -> None:
    g = own_pattern(db, user, gid)
    db.delete(g)
    audit.record(db, "grammar.deleted", user.id, "grammar_pattern", str(gid))


def set_state(db: Session, user: User, gid: uuid.UUID, body: StateIn) -> StateOut:
    g = get_visible(db, user, gid)
    st = _state(db, user, g.id, create=True)
    if body.status is not None:
        st.status = body.status
    if body.favorite is not None:
        st.favorite = body.favorite
    if body.note is not None:
        st.note = body.note.strip() or None
    if body.studied:
        st.last_studied_at = datetime.now(UTC)
    db.flush()
    return _state_out(st)


def assist(db: Session, user: User, body: AssistIn) -> AssistOut:
    """AI Assist untuk tambah manual: mengisi draft. Tidak menyimpan apa pun. Semua isi ditandai AI."""
    from app.services.ai_service import _call
    key = display(body.pattern)
    res, usage = _call(db, user, system=ENRICH_SYSTEM, schema=GrammarEnrichment, prompt_version=GRAMMAR_ENRICH_VERSION,
                       purpose="grammar_assist",
                       content=enrich_prompt([{"key": key, "reading": body.reading, "meaning_source": body.hint}]))
    item = next((i for i in res.items if normalize(i.key) == normalize(key)), res.items[0] if res.items else None)
    if item is None:
        raise _err(502, "ai_empty", "AI tidak mengembalikan isi untuk pola ini. Coba lagi.")
    e = item.model_dump()
    draft, origin = draft_from({"pattern": key, "reading": body.reading, "examples": []} if body.reading else None, e)
    if not draft.pattern:
        draft.pattern = key
    if not draft.reading and item.reading:
        draft.reading = item.reading
        draft.romaji = to_romaji(item.reading)
    ai_fields = [f for f, o in origin.items() if o == "ai_generated"]
    if not body.reading and draft.reading:
        ai_fields.append("reading")
    lv = item.predicted_level if 1 <= item.predicted_level <= 5 else None
    dup = find_duplicate(db, user, key)
    return AssistOut(draft=draft, ai_fields=sorted(set(ai_fields)), predicted_level=lv,
                     level_confidence=max(0.0, min(1.0, item.level_confidence)) if lv else None,
                     model=usage.model, duplicate_of=dup.id if dup else None)
