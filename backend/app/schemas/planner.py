import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.models.enums import Category, PlanItemKind

TIME_RE = r"^([01]\d|2[0-3]):[0-5]\d$"
Intensity = Literal["relaxed", "normal", "intensive"]
ReminderMinutes = Literal[0, 5, 10, 15, 30, 60]


class PlanCreate(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    exam_date: date
    study_days: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4, 5], min_length=1, max_length=7)  # 0 = Senin
    daily_questions: int = Field(default=20, ge=5, le=200)
    focus: list[Category] = Field(default_factory=list, max_length=5)
    mock_every_weeks: int = Field(default=1, ge=1, le=4)
    # Preferensi waktu (disimpan di study_plans.weekly_schedule, tanpa migration)
    jlpt_level: int = Field(default=1, ge=1, le=5)
    start_time: str = Field(default="19:00", pattern=TIME_RE)
    session_minutes: int = Field(default=45, ge=15, le=120)
    break_minutes: int = Field(default=10, ge=0, le=60)
    intensity: Intensity = "normal"
    reminder_minutes: ReminderMinutes = 15


class PlanSettingsPatch(BaseModel):
    """Ubah preferensi rencana aktif. Jam sesi dihitung ulang dari nilai ini, tugas tidak dibuat ulang."""
    title: str | None = Field(default=None, min_length=1, max_length=120)
    jlpt_level: int | None = Field(default=None, ge=1, le=5)
    start_time: str | None = Field(default=None, pattern=TIME_RE)
    session_minutes: int | None = Field(default=None, ge=15, le=120)
    break_minutes: int | None = Field(default=None, ge=0, le=60)
    intensity: Intensity | None = None
    reminder_minutes: ReminderMinutes | None = None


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
    start_at: datetime
    end_at: datetime
    minutes: int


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


class KindProgress(BaseModel):
    kind: PlanItemKind
    total: int
    done: int
    past: int
    past_done: int


class CategoryAccuracy(BaseModel):
    category: Category
    answered: int
    correct: int
    accuracy_pct: float | None


class PlannerSummary(BaseModel):
    streak_current: int
    streak_longest: int
    studied_today: bool
    sessions_done: int
    sessions_missed: int
    minutes_done: int
    week_total: int
    week_done: int
    week_minutes_planned: int
    week_minutes_done: int
    by_kind: list[KindProgress]
    accuracy: list[CategoryAccuracy]


class PlannerOut(BaseModel):
    today: date
    timezone: str
    plan: PlanOut | None
    items: list[PlanItemOut]
    today_items: list[PlanItemOut]
    srs_due: int
    summary: PlannerSummary


class DraftItem(BaseModel):
    scheduled_for: date
    kind: PlanItemKind
    title: str
    target_count: int | None
    start_at: datetime
    end_at: datetime
    minutes: int


class PlanPreviewOut(BaseModel):
    title: str
    starts_on: date
    ends_on: date
    weeks: int
    study_days: int
    total_items: int
    total_minutes: int
    by_kind: dict[str, int]
    weights: dict[str, float]
    accuracy_used: dict[str, float]
    method: str
    items: list[DraftItem]


class ItemPatch(BaseModel):
    completed: bool
