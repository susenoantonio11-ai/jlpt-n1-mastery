import uuid

from fastapi import APIRouter, Query, Response, status

from app.api.deps import CurrentUser, DbSession
from app.models.enums import StudyCardKind
from app.schemas.study_cards import CardBulkIn, CardBulkOut, CardIn, CardList, CardOut, CardPatch, CardStats, ReviewIn
from app.services import study_card_service as svc

router = APIRouter(prefix="/cards", tags=["study-cards"])


@router.get("", response_model=CardList)
def list_cards(user: CurrentUser, db: DbSession, kind: StudyCardKind | None = None, q: str | None = Query(default=None, max_length=64),
               source_question_id: uuid.UUID | None = None, level: int | None = Query(default=None, ge=1, le=5),
               limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0)):
    items, total = svc.list_cards(db, user, kind, q, limit, offset, source_question_id, level)
    return CardList(items=items, total=total)


@router.get("/stats", response_model=CardStats)
def card_stats(user: CurrentUser, db: DbSession):
    return svc.stats(db, user)


@router.get("/review", response_model=list[CardOut])
def review_queue(user: CurrentUser, db: DbSession, kind: StudyCardKind | None = None,
                 limit: int = Query(default=20, ge=1, le=100), due_only: bool = False):
    return svc.review_queue(db, user, kind, limit, due_only=due_only)


@router.post("", response_model=CardOut, status_code=status.HTTP_201_CREATED)
def create_card(body: CardIn, user: CurrentUser, db: DbSession, response: Response):
    card, created = svc.upsert(db, user, body)
    db.commit()
    if not created:
        response.status_code = status.HTTP_200_OK
    return _one(db, user, card.id)


@router.post("/bulk", response_model=CardBulkOut)
def bulk_create(body: CardBulkIn, user: CurrentUser, db: DbSession):
    created = updated = 0
    ids: list[uuid.UUID] = []
    for c in body.cards:
        card, is_new = svc.upsert(db, user, c)
        created += is_new
        updated += not is_new
        ids.append(card.id)
    db.commit()
    return CardBulkOut(created=created, updated=updated, items=[_one(db, user, i) for i in dict.fromkeys(ids)])


@router.patch("/{card_id}", response_model=CardOut)
def patch_card(card_id: uuid.UUID, body: CardPatch, user: CurrentUser, db: DbSession):
    svc.patch(db, user, card_id, body)
    db.commit()
    return _one(db, user, card_id)


@router.delete("/{card_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_card(card_id: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete(db, user, card_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{card_id}/review", response_model=CardOut)
def review_card(card_id: uuid.UUID, body: ReviewIn, user: CurrentUser, db: DbSession):
    out = svc.review(db, user, card_id, body.grade)
    db.commit()
    return out


def _one(db, user, card_id: uuid.UUID) -> CardOut:
    card = svc.get_owned(db, user, card_id)
    return svc.to_out(card, svc._progress(db, user.id, [card]).get(card.id))
