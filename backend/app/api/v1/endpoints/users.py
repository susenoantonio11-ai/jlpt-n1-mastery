from fastapi import APIRouter

from app.api.deps import CurrentUser, DbSession
from app.models import UserSettings
from app.schemas.auth import UserOut, UserSettingsOut, UserSettingsUpdate
from app.services import audit

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=UserOut)
def me(user: CurrentUser):
    return user


@router.get("/me/settings", response_model=UserSettingsOut)
def get_settings_(user: CurrentUser, db: DbSession):
    if user.settings is None:
        user.settings = UserSettings()
        db.commit()
    return user.settings


@router.patch("/me/settings", response_model=UserSettingsOut)
def update_settings(body: UserSettingsUpdate, user: CurrentUser, db: DbSession):
    if user.settings is None:
        user.settings = UserSettings()
    changes = body.model_dump(exclude_unset=True)
    for k, v in changes.items():
        setattr(user.settings, k, v)
    audit.record(db, "user.settings_updated", user.id, "user_settings", str(user.id), meta={"fields": sorted(changes)})
    db.commit()
    db.refresh(user.settings)
    return user.settings
