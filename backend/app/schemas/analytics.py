from datetime import date, datetime

from pydantic import BaseModel

from app.models.enums import Category


class DayPoint(BaseModel):
    date: date
    answered: int
    correct: int
    accuracy_pct: float | None


class CategoryStat(BaseModel):
    category: Category
    available: int
    answered: int
    correct: int
    accuracy_pct: float | None
    avg_time_s: float | None


class DifficultyStat(BaseModel):
    difficulty: int
    answered: int
    correct: int
    accuracy_pct: float | None


class GrammarMastery(BaseModel):
    grammar_id: str
    pattern: str
    meaning_id: str | None
    attempts: int
    correct: int
    accuracy_pct: float


class WeakQuestion(BaseModel):
    question_id: str
    code: str
    category: Category
    stem_excerpt: str
    attempts: int
    correct: int
    last_answered_at: datetime


class SrsStats(BaseModel):
    tracked: int
    new: int
    young: int
    mature: int
    due_now: int
    forecast: list[DayPoint]  # answered = jumlah soal jatuh tempo pada tanggal itu


class MockPoint(BaseModel):
    session_id: str
    submitted_at: datetime
    title: str
    total: int
    correct: int
    sections: list[dict]


class Insight(BaseModel):
    kind: str
    text: str
    evidence: str


class AnalyticsOut(BaseModel):
    range_days: int
    timezone: str
    total_answered: int
    total_correct: int
    accuracy_pct: float | None
    active_days: int
    daily: list[DayPoint]
    weekly: list[DayPoint]  # date = awal minggu (Senin)
    categories: list[CategoryStat]
    difficulties: list[DifficultyStat]
    grammar: list[GrammarMastery]
    weak_questions: list[WeakQuestion]
    srs: SrsStats
    mocks: list[MockPoint]
    insights: list[Insight]
    insights_status: str  # ok | insufficient_data
    min_answers_for_insights: int
