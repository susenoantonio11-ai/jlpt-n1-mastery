import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.enums import TranscriptionStatus


class TranscriptionCreate(BaseModel):
    media_id: uuid.UUID
    language: Literal["auto", "id", "ja"] = "auto"
    model: Literal["small", "medium"] = "small"
    enable_topics: bool = True


class TranscriptionJobOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    media_id: uuid.UUID
    status: TranscriptionStatus
    progress: int
    stage_message: str | None
    language: str
    detected_language: str | None
    model_name: str
    enable_topics: bool
    error_message: str | None
    attempts: int
    max_attempts: int
    cancel_requested: bool
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None
    available_at: datetime
    metrics: dict = {}
    transcript_id: uuid.UUID | None = None
    queue_position: int | None = None  # 1 = berikutnya diproses
    worker_last_seen: datetime | None = None  # heartbeat terbaru dari worker mana pun
    queued_seconds: float | None = None  # lama menunggu di antrean (worker mati/sibuk bila lama)


class TranscriptionOptions(BaseModel):
    languages: list[str]
    models: list[str]
    default_model: str
    worker_last_seen: datetime | None
    max_video_mb: int
    llm_transcribe: bool = False  # True hanya bila admin memilih Gemini untuk transkripsi dan kuncinya ada


class SegmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    sequence_number: int
    start_time: float
    end_time: float
    text: str
    original_text: str | None
    language: str | None
    confidence: float | None
    topic_id: uuid.UUID | None = None


class TranscriptOut(BaseModel):
    id: uuid.UUID
    job_id: uuid.UUID
    media_id: uuid.UUID
    language: str
    full_text: str
    processing_metadata: dict
    created_at: datetime
    updated_at: datetime
    segments: list[SegmentOut]
    verified: bool = False
    verified_at: str | None = None
    edited_segments: int = 0
    copied_to_media: bool | None = None


class TranscriptVerifyIn(BaseModel):
    verified: bool = True


class TopicOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    sequence_number: int
    title: str
    summary: str
    keywords: list[str]
    start_time: float
    end_time: float
    title_edited: bool
    summary_edited: bool
    boundary_score: float | None
    segment_ids: list[uuid.UUID] = []


class TopicsOut(BaseModel):
    transcript_id: uuid.UUID
    topics: list[TopicOut]


class SegmentPatch(BaseModel):
    text: str = Field(min_length=1, max_length=5000)

    @field_validator("text")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Teks segmen tidak boleh kosong")
        return v


class TopicPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    summary: str | None = Field(default=None, max_length=4000)


class TopicMerge(BaseModel):
    topic_ids: list[uuid.UUID] = Field(min_length=2, max_length=50)


class TopicSplit(BaseModel):
    segment_id: uuid.UUID  # segmen pertama topik baru
