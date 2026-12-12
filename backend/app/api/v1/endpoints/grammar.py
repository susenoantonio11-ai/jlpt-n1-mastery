import uuid

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, or_, select

from app.api.deps import CurrentUser, DbSession
from app.models import GrammarPattern, GrammarRelation, Question
from app.models.content import question_grammar
from app.services.question_service import _escape_like, visible_clause

router = APIRouter(prefix="/grammar", tags=["grammar"])


class GrammarOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    code: str
    pattern: str
    reading: str
    meaning_id: str
    formation: str
    usage_notes: str | None
    formality: str | None
    nuance: str | None
    common_mistakes: str | None
    examples: list[dict]
    jlpt_level: int
    origin: str
    verification_status: str
    question_count: int = 0


class RelatedOut(BaseModel):
    id: uuid.UUID
    pattern: str
    meaning_id: str
    relation_type: str
    note_id: str | None


class GrammarDetail(GrammarOut):
    related: list[RelatedOut]


def _counts(db, user, ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    rows = db.execute(select(question_grammar.c.grammar_id, func.count())
                      .join(Question, Question.id == question_grammar.c.question_id)
                      .where(question_grammar.c.grammar_id.in_(ids), visible_clause(user.id))
                      .group_by(question_grammar.c.grammar_id)).all()
    return {gid: n for gid, n in rows}


@router.get("", response_model=list[GrammarOut])
def list_grammar(user: CurrentUser, db: DbSession, q: str | None = Query(default=None, max_length=64),
                 level: int | None = Query(default=None, ge=1, le=5)):
    stmt = select(GrammarPattern).order_by(GrammarPattern.jlpt_level, GrammarPattern.reading)
    if q:
        pat = f"%{_escape_like(q.strip())}%"
        stmt = stmt.where(or_(GrammarPattern.pattern.ilike(pat, escape="\\"), GrammarPattern.reading.ilike(pat, escape="\\"),
                              GrammarPattern.meaning_id.ilike(pat, escape="\\")))
    if level:
        stmt = stmt.where(GrammarPattern.jlpt_level == level)
    items = list(db.scalars(stmt.limit(500)))
    counts = _counts(db, user, [g.id for g in items])
    return [GrammarOut.model_validate(g).model_copy(update={"question_count": counts.get(g.id, 0)}) for g in items]


@router.get("/{gid}", response_model=GrammarDetail)
def grammar_detail(gid: uuid.UUID, user: CurrentUser, db: DbSession):
    g = db.get(GrammarPattern, gid)
    if g is None:
        raise HTTPException(404, detail={"code": "not_found", "message": "Pola grammar tidak ditemukan"})
    rels = db.execute(select(GrammarRelation, GrammarPattern).join(
        GrammarPattern, GrammarPattern.id == GrammarRelation.to_grammar_id).where(GrammarRelation.from_grammar_id == g.id)).all()
    rels += db.execute(select(GrammarRelation, GrammarPattern).join(
        GrammarPattern, GrammarPattern.id == GrammarRelation.from_grammar_id).where(GrammarRelation.to_grammar_id == g.id)).all()
    base = GrammarOut.model_validate(g).model_copy(update={"question_count": _counts(db, user, [g.id]).get(g.id, 0)})
    return GrammarDetail(**base.model_dump(), related=[
        RelatedOut(id=o.id, pattern=o.pattern, meaning_id=o.meaning_id, relation_type=r.relation_type, note_id=r.note_id)
        for r, o in rels])
