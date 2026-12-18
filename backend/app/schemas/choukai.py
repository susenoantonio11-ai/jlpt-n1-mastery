import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class TemplateSectionIn(BaseModel):
    mondai: int = Field(ge=1, le=20)
    question_count: int = Field(ge=1, le=50)
    option_count: int = Field(default=4, ge=2, le=6)   # jumlah pilihan per soal (JLPT N1 Mondai 4 = 3)


class ChoukaiTemplateIn(BaseModel):
    code: str = Field(min_length=2, max_length=64, pattern=r"^[a-z0-9][a-z0-9\-_.]*$")
    title: str = Field(min_length=1, max_length=160)
    jlpt_level: int | None = Field(default=None, ge=1, le=5)
    source_year: int | None = Field(default=None, ge=1984, le=2100)
    sections: list[TemplateSectionIn] = Field(min_length=1, max_length=20)


class ChoukaiTemplateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    code: str
    title: str
    jlpt_level: int | None
    source_year: int | None
    sections: list[TemplateSectionIn]
    total_questions: int
    is_system: bool = False


class ChoukaiExamCreate(BaseModel):
    media_id: uuid.UUID
    template_id: uuid.UUID | None = None      # kosong = template sistem JLPT N1
    auto_publish: bool = True                 # soal masuk Question Bank otomatis begitu struktur lengkap
    title: str | None = Field(default=None, max_length=160)
    include_marker_in_clip: bool = True


class ChoukaiDetectIn(BaseModel):
    template_id: uuid.UUID | None = None
    include_marker_in_clip: bool = True


class ChoukaiPublishIn(BaseModel):
    """Folder tujuan Question Bank. Kosong = pakai folder terakhir, atau tanpa folder."""
    question_bank_folder_id: uuid.UUID | None = None


class ChoukaiKeysIn(BaseModel):
    """Kunci per soal (1..n, None = hapus). source: verified bila dari lembar kunci resmi."""
    keys: dict[uuid.UUID, int | None] = Field(max_length=200)
    source: Literal["verified", "ai_suggested"] = "verified"


class AnomalyOut(BaseModel):
    code: str
    message: str
    time: float | None = None
    mondai: int | None = None
    question: int | None = None


class ChoiceOut(BaseModel):
    position: int
    text: str


class ChoukaiQuestionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    question_number: int
    sub_number: int = 0
    instruction: str | None = None
    form_type: str = "number"
    options: list[ChoiceOut] = []
    key_status: str = "missing"
    source_page: int | None = None
    key_page: int | None = None
    extraction_confidence: float | None = None
    status: str
    marker_start: float | None
    audio_start: float | None
    audio_end: float | None
    speech_end: float | None
    marker_text: str | None
    marker_confidence: float
    sequence_confidence: float
    boundary_confidence: float
    overall_confidence: float
    needs_review: bool
    question_text: str | None
    option_count: int
    correct_option: int | None
    answer_source: str
    explanation: str | None
    corrected_at: datetime | None


class ChoukaiSectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    mondai_number: int
    question_count: int
    status: str
    start_time: float | None
    end_time: float | None
    example_start: float | None
    marker_confidence: float
    questions: list[ChoukaiQuestionOut]


class ChoukaiExamSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    media_id: uuid.UUID
    template_id: uuid.UUID
    title: str
    jlpt_level: int | None
    status: str
    total_duration: float | None
    total_questions: int
    detected_questions: int
    review_count: int = 0
    detected_at: datetime | None
    published_at: datetime | None
    created_at: datetime
    question_bank_folder_id: uuid.UUID | None = None
    auto_publish: bool = True
    material_id: uuid.UUID | None = None          # item Content Studio yang memakai audio ini
    learner_published: bool = False               # sudah dipublish dari Question Bank ke Listening Studio
    # Pemrosesan otomatis (transkripsi) saat status "processing" / "failed"
    processing_stage: str | None = None
    processing_progress: int | None = None
    processing_message: str | None = None
    question_bank_count: int = 0          # soal aktif di Question Bank dari materi ini
    question_bank_keyed: int = 0          # di antaranya yang punya kunci (bisa dipakai Practice Center)
    # Progres user (dari choukai_attempts)
    exam_attempts: int = 0
    last_exam_accuracy: float | None = None
    best_exam_accuracy: float | None = None
    exam_in_progress: bool = False
    learning_in_progress: bool = False


class ChoukaiExamOut(ChoukaiExamSummary):
    transcript_id: uuid.UUID | None
    anomalies: list[AnomalyOut]
    sections: list[ChoukaiSectionOut]


class ChoiceIn(BaseModel):
    text: str = Field(default="", max_length=4000)


KeyStatus = Literal["verified_pdf", "manually_verified", "missing", "uncertain"]


class ChoukaiQuestionPatch(BaseModel):
    """Koreksi manual. Field yang tidak dikirim tidak diubah. Teks panjang (instruksi, pilihan, penjelasan) didukung."""
    audio_start: float | None = Field(default=None, ge=0)
    audio_end: float | None = Field(default=None, gt=0)
    question_text: str | None = Field(default=None, max_length=20000)
    instruction: str | None = Field(default=None, max_length=20000)
    form_type: Literal["number", "descriptive"] | None = None
    options: list[ChoiceIn] | None = Field(default=None, max_length=6)
    option_count: int | None = Field(default=None, ge=2, le=6)
    correct_option: int | None = Field(default=None, ge=1, le=6)
    answer_source: Literal["verified", "ai_suggested", "unavailable"] | None = None
    key_status: KeyStatus | None = None
    explanation: str | None = Field(default=None, max_length=20000)
    mark_reviewed: bool = True

    @model_validator(mode="after")
    def _clip(self):
        if self.audio_start is not None and self.audio_end is not None and self.audio_end <= self.audio_start:
            raise ValueError("audio_end harus lebih besar dari audio_start")
        return self


# ------------------------------------------------------------------------------------- mode belajar/ujian

class LearningSegmentOut(BaseModel):
    start_time: float
    end_time: float
    text: str


class LearningQuestionOut(BaseModel):
    id: uuid.UUID
    mondai_number: int
    question_number: int
    sub_number: int = 0
    instruction: str | None = None
    form_type: str = "number"
    options: list[ChoiceOut] = []
    key_status: str = "missing"
    audio_start: float | None
    audio_end: float | None
    speech_end: float | None
    question_text: str | None
    option_count: int
    correct_option: int | None
    answer_source: str
    explanation: str | None
    topics: list[str] = []
    segments: list[LearningSegmentOut] = []


class LearningViewOut(BaseModel):
    exam_id: uuid.UUID
    media_id: uuid.UUID
    title: str
    status: str
    sections: list[dict]                 # [{mondai_number, question_count}]
    questions: list[LearningQuestionOut]


class ExamClipOut(BaseModel):
    """Isi Exam Mode: hanya klip dan jumlah pilihan. Tanpa transkrip, kunci, atau pembahasan."""
    id: uuid.UUID
    mondai_number: int
    question_number: int
    sub_number: int = 0
    audio_start: float
    audio_end: float
    option_count: int
    form_type: str = "number"
    instruction: str | None = None          # instruksi lembar soal (bukan kunci)
    question_text: str | None = None
    options: list[ChoiceOut] = []           # teks pilihan tercetak di lembar soal, tanpa kunci


class ExamViewOut(BaseModel):
    exam_id: uuid.UUID
    media_id: uuid.UUID
    title: str
    total_duration: float | None
    time_limit_seconds: int
    sections: list[dict]
    questions: list[ExamClipOut]


class ScoreQuestionOut(BaseModel):
    id: uuid.UUID
    mondai_number: int
    question_number: int
    sub_number: int = 0
    options: list[ChoiceOut] = []
    selected: int | None
    correct_option: int | None
    answer_source: str
    result: Literal["correct", "wrong", "unanswered", "no_key"]
    explanation: str | None


class ScoreSectionOut(BaseModel):
    mondai_number: int
    total: int
    correct: int
    answered: int
    with_key: int


class ScoreOut(BaseModel):
    total: int
    answered: int
    correct: int
    with_key: int
    accuracy: float | None             # benar / soal berkunci; None bila belum ada kunci sama sekali
    sections: list[ScoreSectionOut]
    questions: list[ScoreQuestionOut]


# ------------------------------------------------------------------------------- sesi tersimpan (database)

class AttemptStart(BaseModel):
    mode: Literal["exam", "learning"]
    restart: bool = False     # True = kumpulkan sesi berjalan lalu mulai baru


class AttemptResponseIn(BaseModel):
    question_id: uuid.UUID
    selected_option: int | None = Field(default=None, ge=1, le=6)
    is_marked: bool | None = None


class AttemptPatch(BaseModel):
    responses: list[AttemptResponseIn] = Field(default_factory=list, max_length=200)
    current_question_id: uuid.UUID | None = None


class AttemptResponseOut(BaseModel):
    question_id: uuid.UUID
    selected_option: int | None
    is_marked: bool


class AttemptSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: uuid.UUID
    exam_id: uuid.UUID
    mode: str
    status: str
    started_at: datetime
    deadline_at: datetime | None
    submitted_at: datetime | None
    current_question_id: uuid.UUID | None
    total_questions: int
    answered: int
    correct: int | None
    with_key: int | None
    accuracy: float | None


class AttemptOut(AttemptSummary):
    responses: list[AttemptResponseOut] = []
    result: ScoreOut | None = None     # hanya setelah submit (Exam Mode tidak membocorkan kunci sebelumnya)
    server_now: datetime | None = None


class PdfExtractIn(BaseModel):
    document_id: uuid.UUID
    page_from: int = Field(default=1, ge=1, le=2000)
    page_to: int | None = Field(default=None, ge=1, le=2000)
    listening_only: bool = True


class PdfExtractionOut(BaseModel):
    id: uuid.UUID
    status: str
    stage: str | None
    progress: int
    document_id: uuid.UUID | None
    document_name: str | None
    page_from: int
    page_to: int | None
    page_count: int | None
    listening_only: bool
    engine: str | None
    pages: list[dict]
    key_page: int | None
    mondai: list[dict]
    items: int
    keys: int
    anomalies: list[dict]
    reconcile: dict | None
    error_message: str | None
    started_at: datetime | None
    completed_at: datetime | None


# ------------------------------------------------------------------- Listening Studio (learner, baca-saja)

class CatalogQuestionOut(BaseModel):
    id: uuid.UUID
    question_number: int
    sub_number: int = 0
    audio_start: float | None = None
    audio_end: float | None = None


class CatalogMondaiOut(BaseModel):
    mondai_number: int
    question_count: int
    start_time: float | None = None
    questions: list[CatalogQuestionOut] = []


class ChoukaiCatalogItem(BaseModel):
    """Paket listening yang sudah dipublish dari Question Bank. Tanpa kunci, transkrip, atau path storage."""
    id: uuid.UUID                      # id materi Choukai (dipakai Learning/Exam Mode)
    material_id: uuid.UUID             # id materi Content Studio = sumber kanonik Question Bank
    question_bank_record_id: uuid.UUID | None = None
    question_bank_version: int | None = None
    media_id: uuid.UUID
    title: str
    description: str | None = None
    jlpt_level: int | None
    source_label: str | None = None
    source_year: int | None = None
    total_duration: float | None
    mondai_count: int
    question_count: int
    keyed_count: int = 0               # soal dengan kunci terverifikasi (dinilai di Exam Mode)
    status: Literal["published"] = "published"
    published_at: datetime | None = None
    exam_attempts: int = 0
    last_exam_accuracy: float | None = None
    best_exam_accuracy: float | None = None
    exam_in_progress: bool = False
    learning_in_progress: bool = False


class ChoukaiCatalogOut(BaseModel):
    items: list[ChoukaiCatalogItem]
    total: int
    levels: dict[str, int]             # jumlah paket per level (sebelum filter level/cari)


class ChoukaiWorkspaceOut(BaseModel):
    material: ChoukaiCatalogItem
    instruction: str | None = None     # petunjuk lembar soal bila ada (dari PDF/admin)
    mondai: list[CatalogMondaiOut]


class StudioChoukaiOut(BaseModel):
    """Ringkasan struktur Choukai untuk item Content Studio (admin)."""
    exam_id: uuid.UUID
    media_id: uuid.UUID
    status: str
    total_questions: int
    detected_questions: int
    review_count: int
    question_bank_count: int = 0
    question_bank_keyed: int = 0
    template_title: str | None = None
    processing_stage: str | None = None
    processing_progress: int | None = None
    processing_message: str | None = None


class StudioChoukaiCreate(BaseModel):
    template_id: uuid.UUID | None = None
    title: str | None = Field(default=None, max_length=160)
