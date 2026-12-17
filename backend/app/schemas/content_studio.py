"""Skema Content Studio (admin): antrean konten, detail paket materi, publish gate."""
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.learning_materials import FileType, PackageFile

# Tahap siklus konten. Dihitung dari keadaan nyata di database (job, soal, transkrip, status terbit).
Stage = Literal["uploaded", "processing", "failed", "needs_review", "ready_to_publish", "published", "unpublished",
                "archived"]
PublishStatus = Literal["draft", "published", "unpublished", "archived"]
CategoryValue = Literal["kanji", "vocabulary", "grammar", "reading", "listening"]
AssetRole = Literal["primary_audio", "question_document", "answer_key", "transcript", "reference", "video_source"]


class StudioItem(BaseModel):
    id: uuid.UUID
    title: str
    description: str | None
    category: str | None
    category_source: Literal["admin", "detected"] | None
    jlpt_level: int | None
    language: str | None
    source_note: str | None
    file_type: FileType
    is_package: bool
    package_count: int
    publish_status: PublishStatus
    stage: Stage
    stage_reason: str | None
    question_count: int
    gradable_count: int
    views: list[str]
    folder_path: str | None
    updated_at: datetime
    published_at: datetime | None


class StudioSummary(BaseModel):
    total: int
    by_stage: dict[str, int]


class StudioList(BaseModel):
    items: list[StudioItem]
    total: int
    summary: StudioSummary


class StudioJob(BaseModel):
    id: uuid.UUID
    kind: Literal["extraction", "transcription"]
    file_id: uuid.UUID
    file_title: str
    status: str
    progress: int
    stage_message: str | None
    error: str | None
    pending_review: int = 0
    created_at: datetime
    finished_at: datetime | None
    retryable: bool


class GateCheck(BaseModel):
    id: str
    ok: bool
    blocking: bool
    message: str


class StudioDetail(StudioItem):
    files: list[PackageFile]
    jobs: list[StudioJob]
    checklist: list[GateCheck]
    can_publish: bool
    published_by_name: str | None = None


class StudioPatch(BaseModel):
    title: str | None = Field(default=None, max_length=160)
    description: str | None = Field(default=None, max_length=4000)
    category: CategoryValue | None = None
    jlpt_level: int | None = Field(default=None, ge=1, le=5)
    language: Literal["ja", "id", "en"] | None = None
    source_note: str | None = Field(default=None, max_length=255)

    @field_validator("title", "description", "source_note")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return (v or "").strip() or None


class AttachIn(BaseModel):
    source: Literal["document", "media"]
    file_id: uuid.UUID
    role: AssetRole


class FileOption(BaseModel):
    """File milik admin yang bisa dilampirkan ke paket (belum dipakai paket ini)."""
    source: Literal["document", "media"]
    file_id: uuid.UUID
    title: str
    file_type: FileType
    created_at: datetime
    in_package_of: uuid.UUID | None = None
