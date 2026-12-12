import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.models.enums import AnswerOrigin, Category

PracticeModeIn = Literal["learning", "exam", "review", "random", "bookmark"]
MockFormat = Literal["mini", "half", "full"]


class SessionFilters(BaseModel):
    categories: list[Category] = Field(default_factory=list, max_length=5)
    grammar_id: uuid.UUID | None = None
    difficulty: list[int] = Field(default_factory=list, max_length=5)
    tag: str | None = Field(default=None, max_length=48)
    source_document_id: uuid.UUID | None = None
    # Soal yang kuncinya masih saran AI (belum diverifikasi) hanya ikut bila diminta
    include_unverified_keys: bool = False


class PracticeCreate(BaseModel):
    mode: PracticeModeIn = "learning"
    count: int = Field(default=10, ge=1, le=100)
    time_limit_minutes: int | None = Field(default=None, ge=1, le=240)
    filters: SessionFilters = Field(default_factory=SessionFilters)


class MockCreate(BaseModel):
    format: MockFormat = "mini"
    include_unverified_keys: bool = False


class OptionPublic(BaseModel):
    id: uuid.UUID
    position: int
    text_ja: str


class ItemAnswer(BaseModel):
    selected_option_id: uuid.UUID | None
    is_correct: bool | None = None
    correct_option_id: uuid.UUID | None = None


class SessionItem(BaseModel):
    position: int
    question_id: uuid.UUID
    code: str
    section: str | None
    marked: bool
    category: Category
    question_type: str | None
    prompt_ja: str | None
    passage_ja: str | None
    stem_ja: str
    target_text: str | None
    options: list[OptionPublic]
    furigana: dict | None
    answer: ItemAnswer | None
    revealed: bool
    answer_origin: AnswerOrigin | None = None
    explanation: str | None = None
    translation_id: str | None = None
    audio_asset_id: uuid.UUID | None = None
    image_asset_id: uuid.UUID | None = None
    transcript_ja: str | None = None  # skrip audio, hanya setelah jawaban dibuka


class SessionBrief(BaseModel):
    id: uuid.UUID
    kind: str
    mode: str
    status: str
    started_at: datetime
    submitted_at: datetime | None
    time_limit_seconds: int | None
    total_questions: int
    answered: int
    correct_count: int | None
    title: str
    estimated_result: dict | None


class SessionOut(SessionBrief):
    instant_feedback: bool
    remaining_seconds: int | None
    config: dict
    items: list[SessionItem]
    breakdown: list[dict] | None = None


class AnswerIn(BaseModel):
    question_id: uuid.UUID
    option_id: uuid.UUID | None
    time_spent_ms: int | None = Field(default=None, ge=0, le=3_600_000)


class MarkIn(BaseModel):
    question_id: uuid.UUID
    marked: bool


class AvailabilityOut(BaseModel):
    total: int
    by_category: dict[str, int]
    due: int
    wrong: int
    bookmarked: int
    unverified_keys: int
