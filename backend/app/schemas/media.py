import uuid
from datetime import datetime

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models.enums import MediaKind


def _strip(v: str | None) -> str | None:
    if v is None:
        return None
    v = v.strip()
    return v or None


class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    parent_id: uuid.UUID | None = None
    description: str | None = Field(default=None, max_length=255)
    jlpt_level: int | None = Field(default=None, ge=1, le=5)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Nama folder wajib diisi")
        return v


class FolderPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=255)
    # Kirim null secara eksplisit untuk mengosongkan level (campuran)
    jlpt_level: int | None = Field(default=None, ge=1, le=5)


class FolderOut(BaseModel):
    id: uuid.UUID
    parent_id: uuid.UUID | None
    name: str
    description: str | None
    asset_count: int
    folder_count: int
    document_count: int = 0
    question_count: int = 0
    jlpt_level: int | None = None
    created_at: datetime


class FolderOption(BaseModel):
    id: uuid.UUID
    name: str
    path: str  # "N1 2023 Juli / Mondai 1"
    question_count: int = 0
    document_count: int = 0


class FolderCrumb(BaseModel):
    id: uuid.UUID
    name: str


class AssetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    folder_id: uuid.UUID | None
    kind: MediaKind
    title: str
    filename: str
    mime_type: str
    size_bytes: int
    duration_seconds: float | None
    transcript_ja: str | None
    transcript_segments: list[dict] | None = None
    transcript_vocab: list[dict] | None = None
    transcript_origin: str | None = None
    transcript_model: str | None = None
    note: str | None
    created_at: datetime
    question_count: int = 0
    # Dependensi Content Studio: materi yang memakai file ini (sumber utama atau file paket)
    used_in: list["MaterialUse"] = []


class MediaBrief(BaseModel):
    """Ringkasan media yang ditempel ke soal."""
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    kind: MediaKind
    title: str
    mime_type: str
    duration_seconds: float | None
    transcript_ja: str | None
    transcript_segments: list[dict] | None = None
    transcript_vocab: list[dict] | None = None
    transcript_origin: str | None = None


class MaterialUse(BaseModel):
    material_id: uuid.UUID
    title: str | None
    publish_status: str
    role: str


class FolderDocument(BaseModel):
    """Dokumen soal yang diimport ke folder ini."""
    id: uuid.UUID
    filename: str
    mime_type: str
    status: str
    page_count: int | None
    question_count: int
    created_at: datetime
    used_in: list[MaterialUse] = []


class CatalogItem(BaseModel):
    """File dari materi yang DITERBITKAN (Media Library untuk semua user). Tanpa path storage."""
    source: Literal["document", "media"]
    file_id: uuid.UUID
    title: str
    file_type: str
    mime_type: str
    size_bytes: int | None
    duration_seconds: float | None
    page_count: int | None
    role: str
    material_id: uuid.UUID
    material_title: str
    jlpt_level: int | None
    category: str | None
    published_at: datetime | None


class LibrarySection(BaseModel):
    """Ringkasan per section resmi JLPT (dihitung dari jumlah soal per kategori internal)."""
    code: str
    order: int
    label_ja: str
    label_en: str
    count: int


class LibraryCard(BaseModel):
    """Satu kartu Media Library = satu materi/paket yang DITERBITKAN. Hanya metadata dan JUMLAH soal.
    Sengaja TIDAK memuat teks soal, pilihan, kunci, pembahasan, atau transkrip (semua itu hanya di Learning Center)."""
    material_id: uuid.UUID
    title: str
    description: str | None
    jlpt_level: int
    source_note: str | None
    language: str | None
    folder_path: str | None
    asset_types: list[str]
    file_count: int
    question_total: int
    category_counts: dict[str, int]
    sections: list[LibrarySection]
    views: list[str]
    published_at: datetime | None


class LibraryLevel(BaseModel):
    level: int
    count: int


class LibraryOut(BaseModel):
    mapping_version: str
    levels: list[LibraryLevel]
    items: list[LibraryCard]


class BrowseOut(BaseModel):
    folder: FolderOut | None
    path: list[FolderCrumb]
    folders: list[FolderOut]
    assets: list[AssetOut]
    documents: list[FolderDocument] = []
    question_count: int = 0


class AssetBlobIn(BaseModel):
    pathname: str = Field(min_length=1, max_length=512)
    filename: str = Field(min_length=1, max_length=255)
    title: str | None = Field(default=None, max_length=160)
    folder_id: uuid.UUID | None = None
    duration_seconds: float | None = Field(default=None, ge=0, le=6 * 3600)

    _s = field_validator("title")(lambda cls, v: _strip(v))


class AssetPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    folder_id: uuid.UUID | None = None
    move: bool = False  # True: pindahkan ke folder_id (None = root)
    transcript_ja: str | None = Field(default=None, max_length=20000)
    note: str | None = Field(default=None, max_length=255)
    duration_seconds: float | None = Field(default=None, ge=0, le=6 * 3600)


class AssetLocation(BaseModel):
    storage_backend: str
    storage_key: str
    mime_type: str
    filename: str
    url: str | None = None  # URL GET bertanda tangan (backend s3), berumur pendek


AssetOut.model_rebuild()
