import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.models.enums import CollectionStatus, ContentOrigin, StudyCardKind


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
    status: CollectionStatus | None = None
    bookmarked: bool | None = None
    difficulty: int | None = Field(default=None, ge=0, le=5)  # 0 = hapus tingkat kesulitan
    tags: list[str] | None = Field(default=None, max_length=20)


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
    status: CollectionStatus = CollectionStatus.NEW
    bookmarked: bool = False
    difficulty: int | None = None
    tags: list[str] = Field(default_factory=list)
    context_count: int = 0
    jlpt_level: int | None = None
    jlpt_level_estimated: bool = False  # True bila level dari daftar perkiraan (bukan isian user)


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
    vocabulary_week: int = 0
    kanji_week: int = 0
    due_next_24h: int = 0
    favorite: int = 0  # disimpan dari Question Bank / latihan


class ReviewIn(BaseModel):
    grade: Literal["again", "hard", "good", "easy"]


class CardGroup(BaseModel):
    kind: StudyCardKind
    level: int
    number: int
    title: str
    size: int
    collected: int
    set_id: uuid.UUID | None = None
    preview: str = ""


class CardGroupList(BaseModel):
    items: list[CardGroup]
    source: str


class GroupImportIn(BaseModel):
    kind: StudyCardKind
    level: int = Field(ge=1, le=5)
    number: int = Field(ge=1, le=1000)


class GroupImportOut(BaseModel):
    created: int  # baru tersimpan (保存済み)
    existing: int  # sudah ada di koleksi (言葉あり)


class ForecastDay(BaseModel):
    date: str
    count: int


class SrsKindStats(BaseModel):
    """Statistik hafalan satu jenis kartu. Kosakata dan kanji punya jadwal SM-2 masing-masing."""
    kind: StudyCardKind
    total: int
    new: int
    due_now: int
    learning: int
    mature: int
    reviewed_today: int
    not_mastered: int
    by_status: dict[str, int]
    accuracy: float | None
    reviews_total: int
    avg_ease: float | None
    forecast: list[ForecastDay]


class HistoryDay(BaseModel):
    date: str
    vocabulary: int
    kanji: int
    correct: int
    total: int


class HistoryItem(BaseModel):
    card_id: uuid.UUID
    kind: StudyCardKind
    term: str
    reading: str
    grade: str
    interval_after: int
    reviewed_at: datetime


class StudyHistory(BaseModel):
    days: list[HistoryDay]
    active_days: int
    streak: int
    total: int
    recent: list[HistoryItem]
