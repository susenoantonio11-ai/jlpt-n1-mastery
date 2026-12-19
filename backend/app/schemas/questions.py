"""Skema API bank soal (Phase 2)."""
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.enums import AnswerOrigin, Category, ContentOrigin, SourceType, VerificationStatus

MAX_OPTIONS = 6


def _clean(v: str | None) -> str | None:
    if v is None:
        return None
    v = v.strip()
    return v or None


class OptionIn(BaseModel):
    text_ja: str = Field(min_length=1, max_length=500)

    @field_validator("text_ja")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Pilihan jawaban tidak boleh kosong")
        return v


class QuestionIn(BaseModel):
    """Input pembuatan/penyuntingan soal manual.

    `correct_position` 1-based. None berarti kunci jawaban belum diketahui (tidak pernah ditebak).
    `reading`, `translation_id`, `explanation` disimpan sebagai pengayaan dengan origin=user, terpisah
    dari konten asli soal.
    """
    category: Category
    question_type: str | None = Field(default=None, max_length=48)
    prompt_ja: str | None = Field(default=None, max_length=1000)
    stem_ja: str = Field(min_length=1, max_length=4000)
    target_text: str | None = Field(default=None, max_length=64)
    passage_ja: str | None = Field(default=None, max_length=20000)
    options: list[OptionIn] = Field(min_length=2, max_length=MAX_OPTIONS)
    correct_position: int | None = None
    difficulty: int = Field(default=3, ge=1, le=5)
    reading: str | None = Field(default=None, max_length=8000)
    translation_id: str | None = Field(default=None, max_length=8000)
    explanation: str | None = Field(default=None, max_length=20000)
    grammar_ids: list[uuid.UUID] = Field(default_factory=list, max_length=10)
    tags: list[str] = Field(default_factory=list, max_length=20)
    verification_status: VerificationStatus | None = None
    change_note: str | None = Field(default=None, max_length=255)
    # Media dari Media Library (soal 聴解: audio wajib untuk latihan, gambar opsional)
    audio_asset_id: uuid.UUID | None = None
    image_asset_id: uuid.UUID | None = None
    # Folder bersama (Media Library). Hanya diterapkan bila field ini dikirim.
    folder_id: uuid.UUID | None = None
    # Field teks yang isinya diterapkan dari saran AI Assistant / analisis morfologi tanpa diubah user.
    # Disimpan dengan origin yang jujur (ai_generated/analyzer), bukan "ditulis user".
    generated_fields: dict[Literal["reading", "translation_id", "explanation"], Literal["ai_generated", "analyzer"]] = Field(
        default_factory=dict)

    @field_validator("question_type", "prompt_ja", "target_text", "passage_ja", "reading", "translation_id",
                     "explanation", "change_note")
    @classmethod
    def _strip_optional(cls, v: str | None) -> str | None:
        return _clean(v)

    @field_validator("stem_ja")
    @classmethod
    def _strip_stem(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Teks soal wajib diisi")
        return v

    @field_validator("tags")
    @classmethod
    def _tags(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        for t in v:
            t = t.strip().lstrip("#")
            if not t:
                continue
            if len(t) > 48:
                raise ValueError("Tag maksimal 48 karakter")
            if t.lower() not in {x.lower() for x in out}:
                out.append(t)
        return out

    @model_validator(mode="after")
    def _check_correct(self):
        if self.correct_position is not None and not 1 <= self.correct_position <= len(self.options):
            raise ValueError("correct_position di luar jumlah pilihan")
        texts = [o.text_ja for o in self.options]
        if len(set(texts)) != len(texts):
            raise ValueError("Pilihan jawaban tidak boleh ada yang sama")
        if self.verification_status == VerificationStatus.VERIFIED and self.correct_position is None:
            raise ValueError("Soal tanpa kunci jawaban tidak bisa ditandai terverifikasi")
        return self


class OptionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    position: int
    text_ja: str
    is_correct: bool


class GrammarBrief(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    code: str
    pattern: str
    reading: str
    meaning_id: str
    jlpt_level: int


class SourceDocBrief(BaseModel):
    id: uuid.UUID
    filename: str


class FolderBrief(BaseModel):
    id: uuid.UUID
    name: str
    question_count: int = 0


class QuestionListItem(BaseModel):
    id: uuid.UUID
    code: str
    category: Category
    question_type: str | None
    stem_ja: str
    target_text: str | None
    difficulty: int
    answer_origin: AnswerOrigin
    verification_status: VerificationStatus
    source_type: SourceType
    source_document: SourceDocBrief | None
    is_own: bool
    is_bookmarked: bool
    has_note: bool
    grammar: list[GrammarBrief]
    tags: list[str]
    attempts: int
    correct: int
    created_at: datetime
    has_audio: bool = False
    audio_start_ms: int | None = None   # klip soal Choukai di audio master
    audio_end_ms: int | None = None
    folder: FolderBrief | None = None
    needs_classification: bool = False


class QuestionListOut(BaseModel):
    items: list[QuestionListItem]
    total: int
    page: int
    page_size: int


class ExplanationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    kind: str
    language: str
    content: dict
    origin: ContentOrigin
    verification_status: VerificationStatus
    llm_model: str | None
    updated_at: datetime


class NoteOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    body: str
    created_at: datetime
    updated_at: datetime


class MediaRef(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    kind: str
    title: str
    mime_type: str
    duration_seconds: float | None
    transcript_ja: str | None
    transcript_segments: list[dict] | None = None
    transcript_vocab: list[dict] | None = None
    transcript_origin: str | None = None


class QuestionDetail(QuestionListItem):
    audio: MediaRef | None = None
    image: MediaRef | None = None
    prompt_ja: str | None
    passage_ja: str | None               # bacaan efektif: bacaan bersama bila tertaut, selain itu milik soal
    shared_passage: dict | None = None   # {id, key, question_count, question_order, ...} bila tertaut bacaan bersama
    source_page: int | None
    options: list[OptionOut]
    reading: str | None
    translation_id: str | None
    explanation: str | None
    explanations: list[ExplanationOut]
    notes: list[NoteOut]
    updated_at: datetime


class NoteIn(BaseModel):
    body: str = Field(min_length=1, max_length=5000)

    @field_validator("body")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Catatan tidak boleh kosong")
        return v


class VerificationIn(BaseModel):
    verification_status: VerificationStatus
    correct_position: int | None = None


class RevisionOut(BaseModel):
    revision_no: int
    change_note: str | None
    created_at: datetime
    snapshot: dict


class AttemptOut(BaseModel):
    answered_at: datetime
    is_correct: bool
    selected_position: int | None
    time_spent_ms: int | None
    mode: str


class QuestionHistory(BaseModel):
    revisions: list[RevisionOut]
    attempts: list[AttemptOut]


class TagOut(BaseModel):
    id: uuid.UUID
    name: str
    question_count: int


class FacetsOut(BaseModel):
    documents: list[SourceDocBrief]
    tags: list[TagOut]
    grammar: list[GrammarBrief]
    folders: list[FolderBrief] = []


Section = Literal["mojigoi", "bunpou", "dokkai", "choukai"]


class BankCategoryStat(BaseModel):
    key: Section
    total: int
    answered: int


class BankFolderStat(BaseModel):
    id: uuid.UUID | None  # None = soal tanpa folder ("Belum dikelompokkan")
    name: str
    path: str
    parent_id: uuid.UUID | None
    jlpt_level: int | None = None
    question_count: int
    answered_count: int
    bookmarked_count: int
    sections: list[BankCategoryStat]
    category_counts: dict[str, int]
    unclassified_count: int = 0
    created_at: datetime | None
    updated_at: datetime | None


class BankSummaryOut(BaseModel):
    folders: list[BankFolderStat]
    unfiled: BankFolderStat
    total_folders: int
    total_questions: int
    answered_questions: int
    bookmarked_questions: int
    needs_classification: int


SortKey = Literal["newest", "oldest", "difficulty_asc", "difficulty_desc", "code", "weakest"]
