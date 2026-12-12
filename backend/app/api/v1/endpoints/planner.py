import uuid
from datetime import date

from fastapi import APIRouter, Query, Response, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.planner import ItemPatch, PlanCreate, PlannerOut
from app.services import planner_service as svc

router = APIRouter(prefix="/planner", tags=["planner"])


@router.get("", response_model=PlannerOut)
def get_planner(user: CurrentUser, db: DbSession, start: date | None = None, days: int = Query(default=14, ge=1, le=62)):
    return svc.planner(db, user, start, days)


@router.post("/plans", response_model=PlannerOut, status_code=status.HTTP_201_CREATED)
def create_plan(body: PlanCreate, user: CurrentUser, db: DbSession):
    svc.create_plan(db, user, body)
    db.commit()
    return svc.planner(db, user, None, 14)


@router.patch("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
def patch_item(item_id: uuid.UUID, body: ItemPatch, user: CurrentUser, db: DbSession):
    svc.patch_item(db, user, item_id, body)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/plans/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_plan(plan_id: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete_plan(db, user, plan_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
