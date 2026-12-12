import uuid
from datetime import date, datetime

from pydantic import BaseModel, Field

from app.models.enums import Category, PlanItemKind


class PlanCreate(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    exam_date: date
    study_days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5], min_length=1, max_length=7)  # 0 = Senin
    daily_questions: int = Field(default=20, ge=5, le=200)
    focus: list[Category] = Field(default_factory=list, max_length=4)
    mock_every_weeks: int = Field(default=1, ge=1, le=4)


class PlanItemOut(BaseModel):
    id: uuid.UUID
    scheduled_for: date
    kind: PlanItemKind
    title: str
    target_count: int | None
    progress: int
    done: bool
    manual_done: bool
    href: str


class PlanOut(BaseModel):
    id: uuid.UUID
    title: str
    starts_on: date
    ends_on: date | None
    weekly_schedule: dict
    created_at: datetime
    days_to_exam: int | None
    total_items: int
    done_items: int
    past_items: int
    past_done: int


class PlannerOut(BaseModel):
    today: date
    plan: PlanOut | None
    items: list[PlanItemOut]
    srs_due: int


class ItemPatch(BaseModel):
    completed: bool
