import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.enums import AnswerOrigin, Category, DocumentStatus, JobStatus, ReviewStatus


class ImportConfig(BaseModel):
    upload_mode: Literal["direct", "blob", "s3", "unavailable"]
    max_upload_mb: int
    max_pages: int
    accepted_extensions: list[str]
    ai_provider: str
    ai_model: str | None
    ai_configured: bool
    ai_data_notice: str | None
    # OCR lokal di server (tanpa API eksternal) untuk PDF scan dan gambar
    local_ocr_available: bool = False
    local_ocr_engine: str | None = None
    local_ocr_message: str | None = None


class BlobRegisterIn(BaseModel):
    pathname: str = Field(min_length=1, max_length=512)
    filename: str = Field(min_length=1, max_length=255)
    folder_id: uuid.UUID | None = None


class DocumentMoveIn(BaseModel):
    folder_id: uuid.UUID | None = None
    move_questions: bool = True


class JobBrief(BaseModel):
    id: uuid.UUID
    status: JobStatus
    progress_pct: int
    engine: str
    total_units: int
    done_units: int
    candidates: int
    approved: int
    rejected: int
    pending: int
    error_message: str | None
    created_at: datetime
    finished_at: datetime | None


class DocumentOut(BaseModel):
    id: uuid.UUID
    original_filename: str
    mime_type: str
    size_bytes: int
    page_count: int | None
    status: DocumentStatus
    created_at: datetime
    folder_id: uuid.UUID | None = None
    folder_name: str | None = None
    duplicate: bool = False
    latest_job: JobBrief | None = None
    questions_saved: int = 0
    vocabulary_added: int = 0  # kartu kosakata yang dikoleksi dari soal/dokumen ini
    kanji_added: int = 0


class ImportSummary(BaseModel):
    """Statistik halaman Document Import, dihitung dari data asli user."""
    total_documents: int
    documents_week: int
    questions_extracted: int  # kandidat soal dari proses terakhir tiap dokumen
    questions_week: int
    vocabulary_added: int
    vocabulary_week: int
    kanji_added: int
    kanji_week: int


class StartJobIn(BaseModel):
    rights_confirmed: bool
    use_ai: bool = True
    # Menu ekstraksi untuk admin: "local" = tanpa AI (OCR PP-OCRv6 + detektor pola di VPS), "ai" = AI eksternal untuk
    # akurasi tinggi (mis. 読解). Bila diisi, menggantikan use_ai. "ai" ditolak dengan pesan jelas bila API key kosong.
    extraction_mode: Literal["local", "ai"] | None = None
    ai_consent: bool = False
    # Baca setiap halaman PDF sebagai gambar agar ilustrasi/pilihan bergambar (mis. choukai) ikut terbaca
    vision: bool = False

    @model_validator(mode="after")
    def _check(self):
        if not self.rights_confirmed:
            raise ValueError("Konfirmasi bahwa kamu berhak memakai materi ini untuk belajar")
        return self


class UnitOut(BaseModel):
    index: int
    kind: str
    pages: list[int]
    status: str
    error: str | None
    questions: int
    method: str | None
    ocr_confidence: float | None = None
    ocr_engine: str | None = None
    underline: dict | None = None


class JobOut(JobBrief):
    document_id: uuid.UUID
    document_filename: str
    units: list[UnitOut]
    warnings: list[str]
    answer_key_found: int
    llm_provider: str | None
    llm_model: str | None
    retry_after_seconds: int | None = None
    last_error_code: str | None = None
    # Screening JLPT: manifest setiap halaman dan ringkasan section/passage (pass 2)
    page_manifest: dict | None = None
    screening: dict | None = None


class CandidateData(BaseModel):
    """Isi kandidat soal yang bisa diedit di layar review."""
    category: Category
    question_type: str | None = Field(default=None, max_length=48)
    prompt_ja: str | None = Field(default=None, max_length=1000)
    passage_ja: str | None = Field(default=None, max_length=20000)
    stem_ja: str = Field(min_length=1, max_length=4000)
    target_text: str | None = Field(default=None, max_length=64)
    options: list[str] = Field(min_length=2, max_length=6)
    correct_position: int | None = None
    answer_confirmed: bool = False
    explanation: str | None = Field(default=None, max_length=20000)
    difficulty: int = Field(default=3, ge=1, le=5)
    # Gambar soal: penjelasan isi gambar (dibuat AI saat ekstraksi, bisa diedit) dan apakah potongan gambar disimpan
    figure_description: str | None = Field(default=None, max_length=4000)
    include_figure: bool = True
    # 聴解: audio master (media asset paket) + rentang waktu. Hanya diisi admin setelah memastikan buktinya.
    audio_asset_id: uuid.UUID | None = None
    audio_start_ms: int | None = Field(default=None, ge=0)
    audio_end_ms: int | None = Field(default=None, ge=1)

    @field_validator("options")
    @classmethod
    def _opts(cls, v: list[str]) -> list[str]:
        v = [o.strip() for o in v]
        if any(not o for o in v):
            raise ValueError("Pilihan jawaban tidak boleh kosong")
        if len(set(v)) != len(v):
            raise ValueError("Pilihan jawaban tidak boleh ada yang sama")
        return v

    @model_validator(mode="after")
    def _pos(self):
        if self.correct_position is not None and not 1 <= self.correct_position <= len(self.options):
            raise ValueError("Posisi jawaban di luar jumlah pilihan")
        if self.answer_confirmed and self.correct_position is None:
            raise ValueError("Pilih jawaban dulu sebelum mengonfirmasi")
        if (self.audio_start_ms is None) != (self.audio_end_ms is None):
            raise ValueError("Isi awal dan akhir rentang audio, atau kosongkan keduanya")
        if self.audio_start_ms is not None and self.audio_end_ms <= self.audio_start_ms:
            raise ValueError("Akhir rentang audio harus setelah awalnya")
        if self.audio_start_ms is not None and self.audio_asset_id is None:
            raise ValueError("Pilih audio sebelum mengisi rentang waktu")
        return self


class CandidateOut(BaseModel):
    id: uuid.UUID
    sequence_no: int
    number: str | None
    section: str | None
    page: int | None
    source_excerpt: str
    data: CandidateData | None
    raw: dict
    invalid_reason: str | None
    answer_source: str
    answer_origin: AnswerOrigin
    answer_evidence: str | None
    confidence: float | None
    uncertain_spans: list[str]
    review_status: ReviewStatus
    question_id: uuid.UUID | None
    edited: bool
    duplicate_question_id: uuid.UUID | None
    screening: dict | None = None        # grup section, bukti, review flags, passage_id, kebutuhan audio
    passage: dict | None = None          # bacaan bersama (disimpan sekali di reading_passages, dirujuk banyak soal)
    passage_record_id: uuid.UUID | None = None
    question_order: int | None = None    # urutan soal di dalam bacaan (1..N)


class CandidateList(BaseModel):
    items: list[CandidateOut]


class ApproveIn(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=200)
    tags: list[str] = Field(default_factory=list, max_length=10)


class ApproveOut(BaseModel):
    approved: int
    question_ids: list[uuid.UUID]
    skipped: list[dict]
    record_ids: list[uuid.UUID] = []   # record Question Bank (Resources Studio) yang menampung soal tersimpan


class RejectIn(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=200)


class AcknowledgePagesIn(BaseModel):
    pages: list[int] = Field(min_length=1, max_length=500)
    note: str = Field(min_length=3, max_length=300)


class ReprocessIn(BaseModel):
    scope: Literal["failed", "scans"] = "failed"
    pages: list[int] | None = Field(default=None, max_length=500)


# ------------------------------------------------------------------ bacaan bersama 読解 (Shared Passage)

class PassagePatch(BaseModel):
    text: str | None = Field(default=None, max_length=20000)
    title: str | None = Field(default=None, max_length=200)
    review_status: Literal["needs_review", "reviewed"] | None = None
    clear_flags: list[str] | None = Field(default=None, max_length=20)


class PassageLinkIn(BaseModel):
    candidate_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)


class PassageSplitIn(BaseModel):
    candidate_ids: list[uuid.UUID] = Field(min_length=1, max_length=200)
    split_at: int | None = Field(default=None, ge=1, le=20000)
    confirm: bool = False


class PassageMergeIn(BaseModel):
    passage_ids: list[uuid.UUID] = Field(min_length=2, max_length=20)
    confirm: bool = False
