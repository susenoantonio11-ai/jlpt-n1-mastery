from fastapi import APIRouter, Query

from app.api.deps import CurrentUser, DbSession
from app.schemas.analytics import AnalyticsOut
from app.services.analytics_service import build_analytics

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("", response_model=AnalyticsOut)
def analytics(user: CurrentUser, db: DbSession, range_days: int = Query(default=30, ge=7, le=365)):
    return build_analytics(db, user, range_days)
