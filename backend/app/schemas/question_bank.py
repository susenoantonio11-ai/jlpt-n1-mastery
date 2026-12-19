"""Skema Question Bank (admin), Media Library analytics (baca-saja), dan Learning Materials per kategori."""
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

Destination = Literal["learning_material", "media_library"]
TransferStatus = Literal["not_transferred", "queued", "transferred", "failed", "outdated"]
CategoryValue = Literal["kanji", "vocabulary", "grammar", "reading", "listening"]
# Empat Learning Category tampilan. language_knowledge = 言語知識（漢字、語彙）: label gabungan saja,
# data internal kanji dan vocabulary tetap terpisah.
LearningGroup = Literal["language_knowledge", "grammar", "reading", "listening"]
ReviewState = Literal["approved", "in_review", "empty"]
CATEGORY_ORDER = ("kanji", "vocabulary", "grammar", "reading", "listening")


def _clean_name(v: str | None) -> str | None:
    if v is None:
        return None
    v = " ".join(v.split())
    if any(c in v for c in "/\\"):
        raise ValueError("Name cannot contain / or \\")
    return v or None


class TransferState(BaseModel):
    status: TransferStatus
    source_version: int | None = None
    transferred_at: datetime | None = None
    last_error: str | None = None
    attempts: int = 0


class QBRecord(BaseModel):
    id: uuid.UUID
    kind: Literal["material", "collection"] = "material"
    material_id: uuid.UUID | None
    name: str
    folder_id: uuid.UUID | None
    folder_path: str | None
    jlpt_level: int | None
    target_categories: list[str]
    learning_groups: list[LearningGroup]
    category_counts: dict[str, int]
    question_count: int
    gradable_count: int
    pending_review: int
    review_state: ReviewState
    file_type: str
    source_files: list[str]
    description: str | None
    source_note: str | None
    publish_status: str
    version: int
    saved_at: datetime
    updated_at: datetime
    transfers: dict[str, TransferState]
    owner_name: str | None = None      # pemilik soal koleksi (kind=collection)
    system_owned: bool = False         # koleksi soal sistem (owner NULL)


class QBFolder(BaseModel):
    id: uuid.UUID
    parent_id: uuid.UUID | None
    name: str
    path: str
    record_count: int
    question_count: int


class QBSummary(BaseModel):
    total_records: int
    total_questions: int
    levels: dict[str, int]          # "1".."5" -> jumlah soal
    level_records: dict[str, int]   # "1".."5" -> jumlah file/record
    groups: dict[str, int]          # learning group -> jumlah soal
    in_review: int
    ready_to_transfer: int
    unassigned_level: int
    unlinked_questions: int = 0     # soal yang belum dikelola record mana pun (sisa question bank lama)


class QBList(BaseModel):
    items: list[QBRecord]
    total: int
    page: int
    page_size: int
    summary: QBSummary
    folders: list[QBFolder]


class QBRecordPatch(BaseModel):
    name: str | None = Field(default=None, max_length=160)
    jlpt_level: int | None = Field(default=None, ge=1, le=5)
    target_categories: list[CategoryValue] | None = None
    description: str | None = Field(default=None, max_length=4000)
    source_note: str | None = Field(default=None, max_length=255)
    folder_id: uuid.UUID | None = None

    _n = field_validator("name")(lambda cls, v: _clean_name(v))

    @field_validator("description", "source_note")
    @classmethod
    def _strip(cls, v: str | None) -> str | None:
        return (v or "").strip() or None

    @field_validator("target_categories")
    @classmethod
    def _cats(cls, v: list[str] | None) -> list[str] | None:
        return None if v is None else [c for c in CATEGORY_ORDER if c in set(v)]


class QBMoveIn(BaseModel):
    record_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)
    folder_id: uuid.UUID | None = None   # None = keluarkan dari folder (akar Question Bank)


class QBFolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    parent_id: uuid.UUID | None = None

    _n = field_validator("name")(lambda cls, v: _clean_name(v))


class QBFolderPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    parent_id: uuid.UUID | None = None

    _n = field_validator("name")(lambda cls, v: _clean_name(v))


class TransferIn(BaseModel):
    record_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)
    destination: Destination
    # Kunci idempotensi dari klien (satu per klik/konfirmasi). Retry dengan key yang sama tidak menggandakan apa pun.
    idempotency_key: str = Field(min_length=8, max_length=80, pattern=r"^[A-Za-z0-9._:-]+$")
    action: Literal["transfer", "withdraw"] = "transfer"


class TransferItemResult(BaseModel):
    record_id: uuid.UUID
    name: str | None
    status: TransferStatus
    outcome: Literal["transferred", "resynced", "unchanged", "failed", "withdrawn", "replayed", "not_found"]
    message: str | None = None


class TransferOut(BaseModel):
    destination: Destination
    results: list[TransferItemResult]
    transferred: int
    failed: int


class BlockingPages(BaseModel):
    """Halaman dokumen yang gagal/terlewat dan masih memblokir transfer Learning Material."""
    job_id: uuid.UUID
    document_id: uuid.UUID
    title: str
    pages: list[int]


class TransferPreviewItem(BaseModel):
    record_id: uuid.UUID
    name: str
    jlpt_level: int | None
    learning_groups: list[str]
    question_count: int
    current_status: TransferStatus
    ok: bool
    warnings: list[str]
    kind: Literal["material", "collection"] = "material"
    # Perbaikan yang bisa dilakukan admin langsung dari dialog transfer
    needs_level: bool = False
    blocking_pages: list[BlockingPages] = []


class AcknowledgeRecordPagesIn(BaseModel):
    """Admin sadar melewati halaman gagal/terlewat (mis. file sumber hilang dari storage). Wajib alasan, dicatat
    di audit log dan riwayat record."""
    note: str = Field(min_length=10, max_length=300)
    confirm: bool

    @field_validator("note")
    @classmethod
    def _note(cls, v: str) -> str:
        v = " ".join(v.split())
        if len(v) < 10:
            raise ValueError("note must be at least 10 characters")
        return v


class TransferPreview(BaseModel):
    destination: Destination
    items: list[TransferPreviewItem]
    total_questions: int
    ready: int
    blocked: int


class HistoryEntry(BaseModel):
    kind: Literal["revision", "transfer"]
    action: str
    version: int | None
    actor_name: str | None
    created_at: datetime
    changes: dict = {}
    destination: str | None = None
    from_status: str | None = None
    to_status: str | None = None
    error: str | None = None


class QBHistory(BaseModel):
    record_id: uuid.UUID
    name: str
    version: int
    entries: list[HistoryEntry]


class SaveOut(BaseModel):
    record_id: uuid.UUID
    created: bool
    version: int


# ------------------------------------------------------------ Media Library analytics (baca-saja, semua user login)

class LevelBucket(BaseModel):
    level: int
    resources: int
    questions: int


class GroupBucket(BaseModel):
    group: LearningGroup
    resources: int
    questions: int


class AnalyticsResource(BaseModel):
    """Satu resource yang sudah ditransfer ke Media Library. Hanya judul dan JUMLAH, tanpa isi soal."""
    record_id: uuid.UUID
    title: str
    jlpt_level: int | None  # None = record Question Bank belum diberi level
    kind: Literal["material", "collection"] = "material"  # material = file, collection = soal tanpa file
    learning_groups: list[str]
    category_counts: dict[str, int]
    question_total: int
    source_note: str | None
    file_types: list[str]
    transferred_at: datetime | None
    # Tanpa in_learning_center/material_id: Media Library tidak boleh mengarah ke Learning Workspace.
    status: Literal["resource"] = "resource"


class MediaAnalytics(BaseModel):
    total_resources: int
    total_questions: int
    levels_covered: list[int]
    categories_covered: int
    library_studio_total: int
    by_level: list[LevelBucket]
    by_group: list[GroupBucket]
    library_studio: dict[str, dict[str, int]]   # grammar|kanji|vocabulary -> {"1".."5": jumlah soal}
    resources: list[AnalyticsResource]
    unleveled_questions: int = 0  # soal di record tanpa level (bucket level 0 di by_level)
    last_updated: datetime | None
    filters: dict[str, str | int | None]


# ------------------------------------------------------------ Learning Materials per level + kategori

class CatalogMaterial(BaseModel):
    id: uuid.UUID
    title: str
    # material = file Content Studio (punya halaman /practice/materials/{id}); collection = koleksi Question Bank
    kind: Literal["material", "collection"] = "material"
    folder_path: str | None
    category_counts: dict[str, int]
    question_total: int
    # Metadata tampilan Learning Center (baris materi): sumber, tipe file, tanggal terbit. Tanpa isi soal.
    jlpt_level: int | None = None
    source: Literal["document", "media"] = "document"
    file_type: str | None = None
    source_note: str | None = None
    published_at: datetime | None = None


class CatalogLevel(BaseModel):
    level: int
    materials: int
    questions: int


class LearningCatalog(BaseModel):
    level: int
    levels: list[CatalogLevel]
    categories: dict[str, int]          # 5 kategori internal -> jumlah soal siap belajar
    materials: list[CatalogMaterial]
    # Jumlah materi per kategori pada level ini (chip filter Learning Materials). Tidak terpengaruh pencarian.
    category_materials: dict[str, int] = Field(default_factory=dict)
    query: str | None = None


CatalogMode = Literal["learning", "random", "review", "bookmark"]


class CatalogSessionIn(BaseModel):
    """Learning Setup di Learning Center. Default = perilaku lama (mode Learning, semua soal, tanpa kunci AI)."""
    level: int = Field(ge=1, le=5)
    categories: list[CategoryValue] = Field(min_length=1, max_length=5)
    restart: bool = False
    mode: CatalogMode = "learning"
    count: int | None = Field(default=None, ge=1, le=200)
    # Kosong = semua materi yang ditransfer pada level ini. Diisi = hanya materi yang dipilih learner.
    material_ids: list[uuid.UUID] = Field(default_factory=list, max_length=50)
    include_unverified_keys: bool = False
    recommend: bool = False
    difficulty: list[int] = Field(default_factory=list, max_length=5)

    @field_validator("difficulty")
    @classmethod
    def _diff(cls, v: list[int]) -> list[int]:
        if any(d < 1 or d > 5 for d in v):
            raise ValueError("difficulty must be 1..5")
        return sorted(set(v))

    @field_validator("categories")
    @classmethod
    def _cats(cls, v: list[str]) -> list[str]:
        return [c for c in CATEGORY_ORDER if c in set(v)]


class CatalogSessionOut(BaseModel):
    session_id: uuid.UUID
    resumed: bool
    total_questions: int


class CatalogCountOut(BaseModel):
    """Berapa soal yang cocok dengan Learning Setup (mode + level + kategori + materi + opsi), dihitung server."""
    matching: int
    materials: int


class QBQuestionItem(BaseModel):
    """Satu soal di dalam record (tampilan admin Question Bank). Pratinjau teks hanya untuk admin."""
    id: uuid.UUID
    code: str | None
    category: str
    question_type: str | None
    preview: str
    verification_status: str
    answer_origin: str
    has_key: bool
    source_page: int | None
    source_question_number: str | None
    owner_name: str | None
    system_owned: bool
    deleted: bool
    updated_at: datetime


class QBQuestionList(BaseModel):
    record_id: uuid.UUID
    items: list[QBQuestionItem]
    total: int
    page: int
    page_size: int
    category_counts: dict[str, int]


class DeleteFile(BaseModel):
    kind: Literal["document", "media"]
    id: uuid.UUID
    name: str
    role: str | None = None
    storage_backend: str
    # Dipakai materi lain / soal di luar record ini: file TIDAK dihapus
    shared: bool


class DeletePreview(BaseModel):
    record_id: uuid.UUID
    name: str
    kind: Literal["material", "collection"]
    question_count: int
    learning_material: TransferStatus
    media_library: TransferStatus
    sessions: int
    in_progress_sessions: int
    stale_sessions: int = 0  # sesi in_progress tanpa aktivitas >1 jam: ditutup (abandoned) saat dihapus
    answers: int
    bookmarks: int
    files: list[DeleteFile]
    blockers: list[str]
    warnings: list[str]
    requires_withdraw: bool
    can_delete: bool


class DeleteRecordIn(BaseModel):
    confirm: bool
    # Wajib true bila record masih tayang di Learning Material (dicabut dulu, lalu dihapus)
    withdraw: bool = False


class DeleteRecordOut(BaseModel):
    record_id: uuid.UUID
    name: str
    questions_hidden: int
    files_deleted: list[str]
    files_failed: list[str]
    files_kept: list[str]
