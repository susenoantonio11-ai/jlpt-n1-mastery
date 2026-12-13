import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.models.enums import CollectionStatus, ContentOrigin, VocabSource

Grade = Literal["again", "hard", "good", "easy"]


class VocabExampleOut(BaseModel):
    ja: str
    reading: str | None = None  # analisis morfologi otomatis, bisa keliru
    en: str | None = None
    id: str | None = None  # terjemahan Indonesia
    id_origin: ContentOrigin | None = None
    source: str  # tatoeba | ai | user | question
    source_ref: str | None = None
    tokens: list[dict] = []  # furigana per kata [{s, r}] dari analisis morfologi (hanya di detail), bisa keliru


class SrsOut(BaseModel):
    due_at: datetime | None
    interval_days: int
    repetitions: int
    correct_count: int
    incorrect_count: int


class VocabWord(BaseModel):
    """Satu kosakata seperti dilihat user: data master (bila ada) digabung dengan kartu koleksinya (bila ada)."""
    vocabulary_id: uuid.UUID | None
    card_id: uuid.UUID | None
    term: str
    reading: str
    romaji: str | None
    meaning_id: str | None
    meaning_id_origin: ContentOrigin | None
    meanings_en: list[str]
    category: str | None
    category_label: str | None
    jlpt_level: int | None
    level_source: Literal["waller_list", "user"] | None
    set_id: uuid.UUID | None
    set_number: int | None
    position: int | None
    in_collection: bool
    source: VocabSource | None
    status: CollectionStatus | None
    bookmarked: bool
    added_at: datetime | None
    example: VocabExampleOut | None
    srs: SrsOut | None = None


class WordList(BaseModel):
    items: list[VocabWord]
    total: int


class LevelStat(BaseModel):
    level: int
    code: str
    database_total: int
    sets: int
    collected: int
    mastered: int
    learning: int
    new: int


class Overview(BaseModel):
    database_total: int
    collection_total: int
    mastered: int
    learning: int
    familiar: int
    new: int
    bookmarked: int
    due_now: int
    reviewed_today: int
    progress_pct: float  # dikuasai / total database
    levels: list[LevelStat]
    manual: int
    automatic: int
    no_level: int
    attribution: str


class SetOut(BaseModel):
    id: uuid.UUID
    level: int
    number: int
    title: str | None
    personal: bool
    word_count: int
    collected: int
    mastered: int
    learning: int
    progress_pct: float
    last_activity: datetime | None


class SetList(BaseModel):
    items: list[SetOut]


class SetCreateIn(BaseModel):
    level: int = Field(ge=1, le=5)
    title: str | None = Field(default=None, max_length=120)


class ExampleIn(BaseModel):
    ja: str = Field(default="", max_length=400)
    reading: str = Field(default="", max_length=800)
    id: str = Field(default="", max_length=600)
    en: str = Field(default="", max_length=600)


class MyWordIn(BaseModel):
    term: str = Field(min_length=1, max_length=64)
    reading: str = Field(default="", max_length=128)
    romaji: str = Field(default="", max_length=160)
    meaning_id: str = Field(default="", max_length=2000)
    meaning_en: str = Field(default="", max_length=1000)
    category: str = Field(default="", max_length=20)
    jlpt_level: int | None = Field(default=None, ge=1, le=5)
    set_id: uuid.UUID | None = None
    example: ExampleIn | None = None
    status: CollectionStatus = CollectionStatus.NEW
    bookmarked: bool = False
    note: str | None = Field(default=None, max_length=2000)


class MyWordPatch(BaseModel):
    reading: str | None = Field(default=None, max_length=128)
    romaji: str | None = Field(default=None, max_length=160)
    meaning_id: str | None = Field(default=None, max_length=2000)
    meaning_en: str | None = Field(default=None, max_length=1000)
    category: str | None = Field(default=None, max_length=20)
    jlpt_level: int | None = Field(default=None, ge=0, le=5, description="0 = hapus level")
    set_id: uuid.UUID | None = None
    example: ExampleIn | None = None
    status: CollectionStatus | None = None
    bookmarked: bool | None = None


class StateIn(BaseModel):
    status: CollectionStatus | None = None
    bookmarked: bool | None = None


class QuestionRef(BaseModel):
    id: uuid.UUID
    code: str | None
    snippet: str
    sentence: str | None = None  # kalimat tempat kata ditemukan (dari koleksi)


class WordDetail(VocabWord):
    pos: list[str]
    examples: list[VocabExampleOut]
    questions: list[QuestionRef]
    note: str | None
    attribution: str


class TranslateOut(BaseModel):
    filled: int
    remaining: int
    llm_model: str | None


class StudyItem(BaseModel):
    word: VocabWord


class StudySession(BaseModel):
    mode: str
    items: list[VocabWord]


class GradeIn(BaseModel):
    vocabulary_id: uuid.UUID | None = None
    card_id: uuid.UUID | None = None
    grade: Grade


class GradeOut(BaseModel):
    word: VocabWord
    auto_mastered: bool


class ImportOut(BaseModel):
    created: int
    duplicates: int
    errors: list[str]


class ProgressOut(BaseModel):
    overview: Overview
    status_by_level: list[dict]
    due_by_day: list[dict]  # 7 hari ke depan
