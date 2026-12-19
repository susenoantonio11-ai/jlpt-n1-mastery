import uuid

from fastapi import APIRouter, Query, Response, status

from app.api.deps import CurrentUser, DbSession
from app.models.enums import AnswerOrigin, Category, VerificationStatus
from app.schemas.questions import (
    BankSummaryOut, FacetsOut, NoteIn, NoteOut, QuestionDetail, QuestionHistory, QuestionIn, QuestionListOut, Section, SortKey,
    VerificationIn,
)
from app.services import question_service as svc

router = APIRouter(prefix="/questions", tags=["questions"])
notes_router = APIRouter(prefix="/notes", tags=["questions"])


@router.get("", response_model=QuestionListOut)
def list_questions(
    user: CurrentUser, db: DbSession,
    q: str | None = Query(default=None, max_length=100),
    category: Category | None = None,
    grammar_id: uuid.UUID | None = None,
    difficulty: list[int] | None = Query(default=None),
    source_document_id: uuid.UUID | None = None,
    folder_id: uuid.UUID | None = None,
    tag: str | None = Query(default=None, max_length=48),
    bookmarked: bool = False,
    verification: VerificationStatus | None = None,
    answer_origin: AnswerOrigin | None = None,
    ownership: str | None = Query(default=None, pattern="^(own|system)$"),
    unanswered: bool = False,
    sort: SortKey = "newest",
    page: int = Query(default=1, ge=1, le=10_000),
    page_size: int = Query(default=20, ge=1, le=100),
    section: Section | None = None,
    unfiled: bool = False,
    needs_classification: bool = False,
):
    return svc.list_questions(db, user, q=q, category=category, grammar_id=grammar_id, difficulty=difficulty,
                              source_document_id=source_document_id, folder_id=folder_id, tag=tag, bookmarked=bookmarked,
                              verification=verification, answer_origin=answer_origin, ownership=ownership,
                              unanswered=unanswered, sort=sort, page=page, page_size=page_size,
                              section=section, unfiled=unfiled, needs_classification=needs_classification)


@router.get("/bank-summary", response_model=BankSummaryOut)
def bank_summary(user: CurrentUser, db: DbSession):
    return svc.bank_summary(db, user)


@router.get("/facets", response_model=FacetsOut)
def facets(user: CurrentUser, db: DbSession):
    return svc.facets(db, user)


@router.post("", response_model=QuestionDetail, status_code=status.HTTP_201_CREATED)
def create(body: QuestionIn, user: CurrentUser, db: DbSession):
    """Soal manual. Langsung dikelola Question Bank (Resources Studio) lewat record koleksi pemiliknya."""
    from app.services import question_bank_service as qb
    q = svc.create_question(db, user, body)
    qb.attach_question(db, user.id, q, "manual")
    db.commit()
    return svc.question_detail(db, user, svc.get_visible(db, user, q.id))


@router.get("/{qid}", response_model=QuestionDetail)
def detail(qid: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.question_detail(db, user, svc.get_visible(db, user, qid))


@router.put("/{qid}", response_model=QuestionDetail)
def update(qid: uuid.UUID, body: QuestionIn, user: CurrentUser, db: DbSession):
    svc.update_question(db, user, qid, body)
    db.commit()
    db.expire_all()
    return svc.question_detail(db, user, svc.get_visible(db, user, qid))


@router.delete("/{qid}", status_code=status.HTTP_204_NO_CONTENT)
def remove(qid: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete_question(db, user, qid)
    db.commit()
    return Response(status_code=204)


@router.post("/{qid}/duplicate", response_model=QuestionDetail, status_code=status.HTTP_201_CREATED)
def duplicate(qid: uuid.UUID, user: CurrentUser, db: DbSession):
    from app.services import question_bank_service as qb
    q = svc.duplicate_question(db, user, qid)
    qb.attach_question(db, user.id, q, "manual")
    db.commit()
    return svc.question_detail(db, user, svc.get_visible(db, user, q.id))


@router.post("/{qid}/verification", response_model=QuestionDetail)
def verification(qid: uuid.UUID, body: VerificationIn, user: CurrentUser, db: DbSession):
    svc.set_verification(db, user, qid, body)
    db.commit()
    db.expire_all()
    return svc.question_detail(db, user, svc.get_visible(db, user, qid))


@router.put("/{qid}/bookmark", status_code=status.HTTP_204_NO_CONTENT)
def bookmark(qid: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.set_bookmark(db, user, qid, True)
    db.commit()
    return Response(status_code=204)


@router.delete("/{qid}/bookmark", status_code=status.HTTP_204_NO_CONTENT)
def unbookmark(qid: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.set_bookmark(db, user, qid, False)
    db.commit()
    return Response(status_code=204)


@router.post("/{qid}/notes", response_model=NoteOut, status_code=status.HTTP_201_CREATED)
def add_note(qid: uuid.UUID, body: NoteIn, user: CurrentUser, db: DbSession):
    n = svc.add_note(db, user, qid, body)
    db.commit()
    return n


@router.get("/{qid}/history", response_model=QuestionHistory)
def history(qid: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.history(db, user, qid)


@notes_router.patch("/{note_id}", response_model=NoteOut)
def update_note(note_id: uuid.UUID, body: NoteIn, user: CurrentUser, db: DbSession):
    n = svc.update_note(db, user, note_id, body)
    db.commit()
    db.refresh(n)
    return n


@notes_router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_note(note_id: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete_note(db, user, note_id)
    db.commit()
    return Response(status_code=204)
