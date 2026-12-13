import uuid
from datetime import date

from fastapi import APIRouter, Query, Response, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.planner import ItemPatch, PlanCreate, PlannerOut, PlanPreviewOut, PlanSettingsPatch
from app.services import planner_service as svc

router = APIRouter(prefix="/planner", tags=["planner"])


@router.get("", response_model=PlannerOut)
def get_planner(user: CurrentUser, db: DbSession, start: date | None = None, days: int = Query(default=14, ge=1, le=62)):
    return svc.planner(db, user, start, days)


@router.post("/preview", response_model=PlanPreviewOut)
def preview_plan(body: PlanCreate, user: CurrentUser, db: DbSession):
    """Draf rencana (berbasis aturan) untuk ditinjau. Tidak menyimpan apa pun."""
    return svc.preview_plan(db, user, body)


@router.post("/plans", response_model=PlannerOut, status_code=status.HTTP_201_CREATED)
def create_plan(body: PlanCreate, user: CurrentUser, db: DbSession):
    svc.create_plan(db, user, body)
    db.commit()
    return svc.planner(db, user, None, 14)


@router.patch("/plans/{plan_id}", status_code=status.HTTP_204_NO_CONTENT)
def update_plan(plan_id: uuid.UUID, body: PlanSettingsPatch, user: CurrentUser, db: DbSession):
    svc.update_settings(db, user, plan_id, body)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/calendar.ics")
def calendar_ics(user: CurrentUser, db: DbSession):
    body, _ = svc.export_ics(db, user)
    return Response(content=body.encode(), media_type="text/calendar; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="manabi-study-planner.ics"',
                             "Cache-Control": "no-store"})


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
