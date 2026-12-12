from datetime import date, datetime

from pydantic import BaseModel

from app.models.enums import Category, PlanItemKind


class Totals(BaseModel):
    questions_available: int
    questions_completed: int
    total_answers: int
    correct_answers: int
    accuracy_pct: float | None  # None bila belum ada jawaban
    progress_pct: float


class Streak(BaseModel):
    current_days: int
    longest_days: int
    studied_today: bool


class DailyTarget(BaseModel):
    target: int
    answered_today: int
    pct: float


class DayActivity(BaseModel):
    date: date
    answered: int
    correct: int


class CategoryPerformance(BaseModel):
    category: Category
    available: int
    answered: int
    correct: int
    accuracy_pct: float | None


class WeakGrammar(BaseModel):
    grammar_id: str
    pattern: str
    reading: str
    meaning_id: str
    attempts: int
    correct: int
    accuracy_pct: float


class RecentActivity(BaseModel):
    answered_at: datetime
    question_code: str
    category: Category
    stem_excerpt: str
    is_correct: bool
    mode: str


class RecommendedQuestion(BaseModel):
    question_id: str
    code: str
    category: Category
    stem_excerpt: str
    difficulty: int
    reason: str


class Recommendations(BaseModel):
    status: str  # "ok" | "insufficient_data"
    min_attempts_required: int
    items: list[RecommendedQuestion]


class ScheduleItem(BaseModel):
    id: str
    scheduled_for: date
    kind: PlanItemKind
    title: str
    target_count: int | None
    completed: bool


class DashboardSummary(BaseModel):
    display_name: str
    is_demo: bool
    timezone: str
    generated_at: datetime
    totals: Totals
    streak: Streak
    daily_target: DailyTarget
    weekly_activity: list[DayActivity]
    category_performance: list[CategoryPerformance]
    weakest_grammar: list[WeakGrammar]
    recent_activity: list[RecentActivity]
    recommendations: Recommendations
    upcoming_schedule: list[ScheduleItem]
