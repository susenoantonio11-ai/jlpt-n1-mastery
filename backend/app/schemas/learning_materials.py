"""Skema Learning Materials (Learning Center) dan Learning Workspace."""
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

MaterialStatus = Literal["ready", "processing", "needs_review", "not_processed", "failed"]
MaterialView = Literal["quiz", "reader", "transcript"]
MaterialSource = Literal["document", "media"]
FileType = Literal["pdf", "document", "image", "audio", "video"]


class MaterialOut(BaseModel):
    id: uuid.UUID
    title: str
    source: MaterialSource
    source_id: uuid.UUID
    file_type: FileType
    mime_type: str
    folder_id: uuid.UUID | None
    folder_path: str | None
    # Level efektif: konfirmasi user > level folder. NULL = Unassigned (tidak pernah ditebak dari nama file)
    jlpt_level: int | None
    level_source: Literal["user", "folder"] | None
    folder_level: int | None
    category: str | None
    status: MaterialStatus
    status_reason: str | None
    views: list[MaterialView]
    question_count: int
    gradable_count: int
    page_count: int | None
    duration_seconds: float | None
    progress_position: int | None
    progress_total: int | None
    updated_at: datetime
    last_opened_at: datetime | None
    # Content Studio: status terbit dan kurasi admin. owned=False berarti materi published milik admin (baca-saja).
    publish_status: Literal["draft", "published", "unpublished", "archived"] = "draft"
    owned: bool = True
    description: str | None = None
    source_note: str | None = None
    package_count: int = 0


class MaterialListOut(BaseModel):
    items: list[MaterialOut]
    total: int
    by_level: dict[str, int]
    unassigned: int
    by_category: dict[str, int]


class ReaderPage(BaseModel):
    page: int | None
    text: str


class TranscriptLine(BaseModel):
    start: float
    end: float
    text: str


class TranscriptSection(BaseModel):
    title: str
    start: float
    end: float
    summary: str | None = None
    lines: list[TranscriptLine]


class VocabItem(BaseModel):
    word: str
    reading: str | None = None
    meaning: str | None = None


class PackageFile(BaseModel):
    """File dalam paket materi. Sumber utama ditandai role=primary."""
    link_id: uuid.UUID | None = None  # id baris learning_material_assets (None untuk sumber utama)
    source: MaterialSource
    file_id: uuid.UUID
    role: str
    title: str
    file_type: FileType
    mime_type: str
    size_bytes: int | None = None
    duration_seconds: float | None = None
    page_count: int | None = None


class MaterialDetail(MaterialOut):
    notes: str | None
    progress: dict
    pages: list[ReaderPage] = Field(default_factory=list)
    sections: list[TranscriptSection] = Field(default_factory=list)
    vocabulary: list[VocabItem] = Field(default_factory=list)
    media_asset_id: uuid.UUID | None = None
    document_id: uuid.UUID | None = None
    active_session_id: uuid.UUID | None = None
    package: list[PackageFile] = Field(default_factory=list)


class MaterialPatch(BaseModel):
    # Konfirmasi level oleh user. NULL = kembali ikut level folder
    jlpt_level: int | None = Field(default=None, ge=1, le=5)
    notes: str | None = Field(default=None, max_length=20000)
    progress: dict | None = None


class MaterialSessionIn(BaseModel):
    include_unverified_keys: bool = False
    restart: bool = False


class MaterialSessionOut(BaseModel):
    session_id: uuid.UUID
    resumed: bool
