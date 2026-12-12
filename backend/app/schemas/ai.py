import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.questions import QuestionDetail


class EnrichOut(BaseModel):
    question: QuestionDetail
    key_status: str | None = None
    skipped_human_content: list[str] = []
    linked_grammar: list[str] = []


class AssistIn(BaseModel):
    prompt_ja: str | None = Field(default=None, max_length=1000)
    passage_ja: str | None = Field(default=None, max_length=20000)
    stem_ja: str = Field(min_length=1, max_length=4000)
    target_text: str | None = Field(default=None, max_length=64)
    options: list[str] = Field(min_length=2, max_length=6)
    correct_position: int | None = None

    @field_validator("options")
    @classmethod
    def _opts(cls, v: list[str]) -> list[str]:
        v = [o.strip() for o in v]
        if any(not o or len(o) > 500 for o in v):
            raise ValueError("Isi semua pilihan jawaban dulu")
        return v


class AssistOut(BaseModel):
    category: str
    question_type: str | None
    difficulty: int
    translation_id: str
    explanation_id: str
    suggested_position: int | None
    answer_conflict: bool
    issues: list[str]
    grammar_patterns: list[str]
    grammar_ids: list[uuid.UUID]
    reading: str | None
    model: str


class TutorIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    conversation_id: uuid.UUID | None = None
    question_id: uuid.UUID | None = None


class MessageOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    role: str
    content: str
    created_at: datetime


class ConversationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    title: str | None
    question_id: uuid.UUID | None
    model: str | None
    updated_at: datetime


class ConversationDetail(ConversationOut):
    messages: list[MessageOut]


class AIStatus(BaseModel):
    configured: bool
    provider: str
    model: str | None
    daily_limit: int
    used_last_24h: int
    data_notice: str | None
