import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.models.enums import CollectionStatus, GrammarLevelSource, JobStatus, ReviewStatus

DRAFT_TEXT_FIELDS = (
    "reading", "romaji", "category", "meaning_id", "meaning_en", "explanation_id", "explanation_en", "formation",
    "connections", "usage_notes", "nuance", "formality", "common_mistakes", "exam_tips",
)
DRAFT_FIELDS = ("pattern", *DRAFT_TEXT_FIELDS, "similar", "examples")
GrammarAction = Literal["create", "update", "add_examples", "add_source", "skip"]
DuplicateStatus = Literal["new", "duplicate_own", "duplicate_system"]


class ExampleIn(BaseModel):
    ja: str = Field(min_length=1, max_length=400)
    id: str = Field(default="", max_length=600)
    en: str = Field(default="", max_length=600)
    origin: Literal["source", "ai_generated", "user"] = "user"
    translation_origin: Literal["source", "ai_generated", "user"] | None = None

    @field_validator("ja", "id", "en")
    @classmethod
    def _strip(cls, v: str) -> str:
        return v.strip()


class SimilarIn(BaseModel):
    pattern: str = Field(min_length=1, max_length=64)
    difference_id: str = Field(default="", max_length=600)


class GrammarDraft(BaseModel):
    """Isi pola grammar yang bisa diedit (tambah manual, edit kandidat import, edit pola milik sendiri)."""
    pattern: str = Field(min_length=1, max_length=64)
    reading: str = Field(default="", max_length=64)
    romaji: str = Field(default="", max_length=128)
    category: str = Field(default="", max_length=48)
    meaning_id: str = Field(default="", max_length=600)
    meaning_en: str = Field(default="", max_length=600)
    explanation_id: str = Field(default="", max_length=4000)
    explanation_en: str = Field(default="", max_length=4000)
    formation: str = Field(default="", max_length=1000)
    connections: str = Field(default="", max_length=600)
    usage_notes: str = Field(default="", max_length=2000)
    nuance: str = Field(default="", max_length=2000)
    formality: str = Field(default="", max_length=64)
    common_mistakes: str = Field(default="", max_length=2000)
    exam_tips: str = Field(default="", max_length=2000)
    similar: list[SimilarIn] = Field(default_factory=list, max_length=10)
    examples: list[ExampleIn] = Field(default_factory=list, max_length=20)

    @field_validator("pattern", *DRAFT_TEXT_FIELDS)
    @classmethod
    def _strip(cls, v: str) -> str:
        return (v or "").strip()


class GrammarCreateIn(GrammarDraft):
    jlpt_level: int = Field(ge=1, le=5)
    difficulty: int | None = Field(default=None, ge=1, le=5)
    ai_fields: list[str] = Field(default_factory=list, max_length=30,
                                 description="Kolom yang berasal dari AI Assist dan tidak diubah user")
    note: str | None = Field(default=None, max_length=4000)


class GrammarPatchIn(GrammarDraft):
    jlpt_level: int | None = Field(default=None, ge=1, le=5)
    difficulty: int | None = Field(default=None, ge=1, le=5)
    ai_fields: list[str] = Field(default_factory=list, max_length=30)


class LevelPatchIn(BaseModel):
    jlpt_level: int = Field(ge=1, le=5)


class StateIn(BaseModel):
    status: CollectionStatus | None = None
    favorite: bool | None = None
    note: str | None = Field(default=None, max_length=4000)
    studied: bool = False


class StateOut(BaseModel):
    status: CollectionStatus = CollectionStatus.NEW
    favorite: bool = False
    note: str | None = None
    last_studied_at: datetime | None = None


class GrammarItem(BaseModel):
    id: uuid.UUID
    code: str
    pattern: str
    reading: str
    romaji: str | None
    category: str | None
    meaning_id: str
    meaning_en: str | None
    jlpt_level: int
    level_source: GrammarLevelSource
    level_confidence: float | None
    level_needs_review: bool
    difficulty: int | None
    owned: bool
    origin: str
    verification_status: str
    source_document_id: uuid.UUID | None
    created_at: datetime
    question_count: int = 0
    state: StateOut


class ExampleOut(BaseModel):
    ja: str
    reading: str | None = None
    tokens: list[dict] = Field(default_factory=list, description="Furigana dari analisis morfologi")
    id: str = ""
    en: str = ""
    origin: str = "user"
    translation_origin: str | None = None
    personal: bool = False


class RelatedOut(BaseModel):
    id: uuid.UUID | None
    pattern: str
    reading: str | None = None
    romaji: str | None = None
    meaning_id: str | None = None
    jlpt_level: int | None = None
    relation_type: str
    note_id: str | None = None


class SourceOut(BaseModel):
    document_id: uuid.UUID | None = None
    filename: str
    page: int | None = None
    section: str | None = None
    excerpt: str | None = None
    personal: bool = False


class GrammarDetail(GrammarItem):
    explanation_id: str | None
    explanation_en: str | None
    formation: str
    connections: str | None
    usage_notes: str | None
    nuance: str | None
    formality: str | None
    common_mistakes: str | None
    exam_tips: str | None
    examples: list[ExampleOut]
    similar: list[SimilarIn]
    related: list[RelatedOut]
    sources: list[SourceOut]
    field_origin: dict[str, str]
    editable: bool


class LevelSummary(BaseModel):
    level: int = Field(description="0 = semua level")
    total: int
    mastered: int
    familiar: int
    learning: int
    recent: int
    needs_review: int
    favorite: int
    progress_pct: int


class FacetDoc(BaseModel):
    id: uuid.UUID
    filename: str
    count: int


class GrammarFacets(BaseModel):
    levels: list[LevelSummary]
    categories: list[str]
    documents: list[FacetDoc]


class AssistIn(BaseModel):
    pattern: str = Field(min_length=1, max_length=64)
    reading: str = Field(default="", max_length=64)
    hint: str = Field(default="", max_length=600)


class AssistOut(BaseModel):
    draft: GrammarDraft
    ai_fields: list[str]
    predicted_level: int | None
    level_confidence: float | None
    model: str
    duplicate_of: uuid.UUID | None = None


# ------------------------------------------------------------------ import

class GrammarStartIn(BaseModel):
    document_id: uuid.UUID
    ai_consent: bool = False
    vision: bool = False
    force: bool = Field(default=False, description="Proses ulang dokumen yang sudah pernah diimport")


class GrammarJobOut(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    document_filename: str
    status: JobStatus
    history_status: Literal["uploaded", "processing", "review_required", "completed", "failed"]
    progress_pct: int
    engine: str
    total_units: int
    done_units: int
    failed_units: int
    extracted: int
    approved: int
    imported: int
    rejected: int
    pending: int
    errors: list[str]
    warnings: list[str]
    llm_provider: str | None
    llm_model: str | None
    created_at: datetime
    finished_at: datetime | None
    retry_after_seconds: int | None = None
    last_error_code: str | None = None
    reused: bool = False
    ignored_examples: list[dict] = Field(default_factory=list)


class CandidateOut(BaseModel):
    id: uuid.UUID
    sequence_no: int
    page: int | None
    pages: list[int]
    section: str | None
    source_excerpt: str
    draft: GrammarDraft
    field_origin: dict[str, str]
    from_document: dict
    confidence: float | None
    level: int | None
    level_source: GrammarLevelSource | None
    level_confidence: float | None
    level_needs_review: bool
    level_note: str | None
    enrich_status: str
    duplicate_status: DuplicateStatus
    duplicate_id: uuid.UUID | None
    duplicate_pattern: str | None
    suggested_action: GrammarAction
    review_status: ReviewStatus
    action: str | None
    grammar_id: uuid.UUID | None
    edited: bool


class CandidatePatchIn(BaseModel):
    draft: GrammarDraft | None = None
    level: int | None = Field(default=None, ge=1, le=5)


class ApproveItem(BaseModel):
    id: uuid.UUID
    action: GrammarAction | None = None


class GrammarApproveIn(BaseModel):
    items: list[ApproveItem] = Field(min_length=1, max_length=500)


class GrammarApproveOut(BaseModel):
    created: int
    updated: int
    examples_added: int
    sources_added: int
    skipped: list[dict]
    grammar_ids: list[uuid.UUID]


class GrammarRejectIn(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=500)
