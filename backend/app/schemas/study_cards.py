import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.models.enums import ContentOrigin, StudyCardKind


class CardIn(BaseModel):
    kind: StudyCardKind
    term: str = Field(min_length=1, max_length=64)
    reading: str = Field(default="", max_length=128)
    meaning_id: str = Field(min_length=1, max_length=2000)
    details: dict = Field(default_factory=dict)
    note: str | None = Field(default=None, max_length=2000)
    source_question_id: uuid.UUID | None = None
    from_ai: bool = False  # True bila disimpan dari pembahasan AI, maka origin = ai_generated


class CardBulkIn(BaseModel):
    cards: list[CardIn] = Field(min_length=1, max_length=100)


class CardPatch(BaseModel):
    reading: str | None = Field(default=None, max_length=128)
    meaning_id: str | None = Field(default=None, min_length=1, max_length=2000)
    details: dict | None = None
    note: str | None = Field(default=None, max_length=2000)
    verified: bool | None = None  # True: user sudah mengecek isi kartu, origin jadi user


class CardSrs(BaseModel):
    due_at: datetime | None
    interval_days: int
    repetitions: int
    correct_count: int
    incorrect_count: int


class CardOut(BaseModel):
    id: uuid.UUID
    kind: StudyCardKind
    term: str
    reading: str
    meaning_id: str
    details: dict
    note: str | None
    source_question_id: uuid.UUID | None
    origin: ContentOrigin
    created_at: datetime
    srs: CardSrs | None


class CardList(BaseModel):
    items: list[CardOut]
    total: int


class CardBulkOut(BaseModel):
    created: int
    updated: int
    items: list[CardOut]


class CardStats(BaseModel):
    vocabulary: int
    kanji: int
    due_now: int
    new: int
    reviewed_today: int


class ReviewIn(BaseModel):
    grade: Literal["again", "hard", "good", "easy"]
