"""Choukai (聴解): satu audio utuh di Media Library menjadi materi ujian terstruktur.

File audio TIDAK pernah dipotong atau diduplikasi. Setiap soal adalah klip virtual [audio_start, audio_end)
di atas media_assets yang sama, sehingga Learning Mode dan Exam Mode memakai satu sumber. Struktur dideteksi
dari transkrip (app.services.choukai_structure) lalu bisa dikoreksi manual. Hasil deteksi AI awal disimpan
terpisah (ai_original) supaya koreksi manual selalu bisa diaudit.
"""
import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin

CHOUKAI_EXAM_STATUSES = ("processing", "failed", "needs_review", "ready", "published")
CHOUKAI_QUESTION_STATUSES = ("detected", "missing", "corrected")
CHOUKAI_ANSWER_SOURCES = ("verified", "ai_suggested", "unavailable")
# Asal kunci: dari tabel kunci PDF, diverifikasi manual, belum ada, atau meragukan (tidak dinilai otomatis)
CHOUKAI_KEY_STATUSES = ("verified_pdf", "manually_verified", "missing", "uncertain")
CHOUKAI_FORM_TYPES = ("number", "descriptive")
CHOUKAI_PDF_STATUSES = ("queued", "processing", "completed", "failed")


class ChoukaiTemplate(TimestampMixin, Base):
    """Struktur ujian yang bisa diatur tanpa mengubah kode (mis. Mondai 1-5 = 6/7/6/14/3 soal)."""
    __tablename__ = "choukai_templates"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("users.id", ondelete="CASCADE"), index=True,
        comment="NULL = template sistem, terlihat oleh semua user")
    code: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    title: Mapped[str] = mapped_column(sa.String(160), nullable=False)
    jlpt_level: Mapped[int | None] = mapped_column(sa.SmallInteger)
    source_year: Mapped[int | None] = mapped_column(sa.SmallInteger)
    sections: Mapped[list] = mapped_column(JSONB, nullable=False, comment="[{mondai, question_count}]")
    total_questions: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False)
    is_active: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True, server_default=sa.true())

    __table_args__ = (
        sa.CheckConstraint("jlpt_level IS NULL OR jlpt_level BETWEEN 1 AND 5", name="choukai_template_level"),
        sa.CheckConstraint("total_questions BETWEEN 1 AND 500", name="choukai_template_total"),
        # Kode unik per pemilik; template sistem (owner NULL) unik lewat indeks parsial
        sa.Index("uq_choukai_templates_owner_code", "owner_id", "code", unique=True,
                 postgresql_where=sa.text("owner_id IS NOT NULL")),
        sa.Index("uq_choukai_templates_system_code", "code", unique=True,
                 postgresql_where=sa.text("owner_id IS NULL")),
    )


class ChoukaiExam(TimestampMixin, Base):
    """Materi Choukai: satu media audio + template + hasil deteksi struktur."""
    __tablename__ = "choukai_exams"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False,
                                                index=True)
    media_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("media_assets.id", ondelete="CASCADE"), nullable=False,
                                                unique=True, comment="Satu audio = satu materi (dipakai dua mode)")
    template_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("choukai_templates.id", ondelete="RESTRICT"),
                                                   nullable=False, index=True)
    transcript_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("transcripts.id", ondelete="SET NULL"), comment="Transkrip sumber deteksi")
    title: Mapped[str] = mapped_column(sa.String(160), nullable=False)
    jlpt_level: Mapped[int | None] = mapped_column(sa.SmallInteger)
    status: Mapped[str] = mapped_column(sa.String(16), nullable=False, default="needs_review")
    total_duration: Mapped[float | None] = mapped_column(sa.Float)
    total_questions: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=0)
    detected_questions: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=0)
    anomalies: Mapped[list] = mapped_column(JSONB, nullable=False, default=list,
                                            server_default=sa.text("'[]'::jsonb"))
    detected_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    question_bank_folder_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("media_folders.id", ondelete="SET NULL"),
        comment="Folder tujuan Question Bank saat publish (terpisah dari folder audio di Media Library)")
    published_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    auto_publish: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, default=True, server_default=sa.true(),
        comment="Soal langsung masuk Question Bank begitu struktur lengkap (tanpa tombol publish)")

    sections: Mapped[list["ChoukaiSection"]] = relationship(
        back_populates="exam", cascade="all, delete-orphan", order_by="ChoukaiSection.mondai_number")

    __table_args__ = (
        sa.CheckConstraint(f"status IN {CHOUKAI_EXAM_STATUSES}", name="choukai_exam_status"),
        sa.CheckConstraint("jlpt_level IS NULL OR jlpt_level BETWEEN 1 AND 5", name="choukai_exam_level"),
    )


class ChoukaiSection(Base):
    __tablename__ = "choukai_sections"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exam_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("choukai_exams.id", ondelete="CASCADE"), nullable=False)
    mondai_number: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False)
    question_count: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False)
    status: Mapped[str] = mapped_column(sa.String(16), nullable=False, comment="detected | missing")
    start_time: Mapped[float | None] = mapped_column(sa.Float)
    end_time: Mapped[float | None] = mapped_column(sa.Float)
    example_start: Mapped[float | None] = mapped_column(sa.Float, comment="Awal contoh (例), bukan soal")
    marker_confidence: Mapped[float] = mapped_column(sa.Float, nullable=False, default=0.0)

    exam: Mapped[ChoukaiExam] = relationship(back_populates="sections")
    questions: Mapped[list["ChoukaiQuestion"]] = relationship(
        back_populates="section", cascade="all, delete-orphan",
        order_by="[ChoukaiQuestion.question_number, ChoukaiQuestion.sub_number]")

    __table_args__ = (
        sa.UniqueConstraint("exam_id", "mondai_number", name="uq_choukai_sections_exam_mondai"),
        sa.CheckConstraint("status IN ('detected', 'missing')", name="choukai_section_status"),
    )


class ChoukaiQuestion(TimestampMixin, Base):
    __tablename__ = "choukai_questions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    section_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("choukai_sections.id", ondelete="CASCADE"),
                                                  nullable=False)
    exam_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("choukai_exams.id", ondelete="CASCADE"), nullable=False,
                                               index=True)
    question_number: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, comment="Di-reset tiap Mondai")
    sub_number: Mapped[int] = mapped_column(
        sa.SmallInteger, nullable=False, default=0, server_default="0",
        comment="0 = soal tunggal; 1,2 = 質問1/質問2 dalam satu 番 (berbagi klip audio yang sama)")
    status: Mapped[str] = mapped_column(sa.String(16), nullable=False)
    marker_start: Mapped[float | None] = mapped_column(sa.Float)
    audio_start: Mapped[float | None] = mapped_column(sa.Float)
    audio_end: Mapped[float | None] = mapped_column(sa.Float)
    speech_end: Mapped[float | None] = mapped_column(sa.Float, comment="Akhir ucapan sebelum jeda menjawab")
    next_marker_start: Mapped[float | None] = mapped_column(sa.Float)
    marker_text: Mapped[str | None] = mapped_column(sa.String(32))
    marker_raw: Mapped[str | None] = mapped_column(sa.Text, comment="Teks ASR asli segmen penanda (audit)")
    marker_confidence: Mapped[float] = mapped_column(sa.Float, nullable=False, default=0.0)
    sequence_confidence: Mapped[float] = mapped_column(sa.Float, nullable=False, default=0.0)
    boundary_confidence: Mapped[float] = mapped_column(sa.Float, nullable=False, default=0.0)
    overall_confidence: Mapped[float] = mapped_column(sa.Float, nullable=False, default=0.0)
    needs_review: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True)
    ai_original: Mapped[dict | None] = mapped_column(JSONB, comment="Hasil deteksi AI awal, tidak ditimpa koreksi")
    question_text: Mapped[str | None] = mapped_column(sa.Text, comment="Hanya dari sumber nyata, tidak dikarang")
    option_count: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=4, server_default="4")
    correct_option: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="1-based; NULL = kunci belum ada")
    answer_source: Mapped[str] = mapped_column(sa.String(16), nullable=False, default="unavailable",
                                               server_default="unavailable")
    explanation: Mapped[str | None] = mapped_column(sa.Text)
    instruction: Mapped[str | None] = mapped_column(sa.Text, comment="Instruksi/keterangan soal (dari PDF atau manual)")
    form_type: Mapped[str] = mapped_column(sa.String(16), nullable=False, default="number", server_default="number",
                                           comment="number = pilihan angka saja; descriptive = pilihan bertulisan")
    options: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default=sa.text("'[]'::jsonb"),
                                          comment="[{position, text}] teks pilihan deskriptif dari PDF/manual")
    key_status: Mapped[str] = mapped_column(sa.String(24), nullable=False, default="missing", server_default="missing")
    source_page: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Halaman PDF sumber teks soal")
    key_page: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Halaman PDF sumber kunci")
    extraction_confidence: Mapped[float | None] = mapped_column(sa.Float, comment="Confidence teks PDF/OCR")
    pdf_original: Mapped[dict | None] = mapped_column(
        JSONB, comment="Nilai terakhir dari PDF; field yang berbeda dari ini dianggap diedit manual dan dipertahankan")
    corrected_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))

    section: Mapped[ChoukaiSection] = relationship(back_populates="questions")

    __table_args__ = (
        sa.UniqueConstraint("section_id", "question_number", "sub_number", name="uq_choukai_questions_section_number"),
        sa.CheckConstraint(f"key_status IN {CHOUKAI_KEY_STATUSES}", name="choukai_question_key_status"),
        sa.CheckConstraint(f"form_type IN {CHOUKAI_FORM_TYPES}", name="choukai_question_form_type"),
        sa.CheckConstraint("sub_number BETWEEN 0 AND 9", name="choukai_question_sub_number"),
        sa.CheckConstraint(f"status IN {CHOUKAI_QUESTION_STATUSES}", name="choukai_question_status"),
        sa.CheckConstraint(f"answer_source IN {CHOUKAI_ANSWER_SOURCES}", name="choukai_question_answer_source"),
        sa.CheckConstraint("audio_start IS NULL OR audio_end IS NULL OR audio_end > audio_start",
                           name="choukai_question_clip"),
        sa.CheckConstraint("option_count BETWEEN 2 AND 6", name="choukai_question_option_count"),
        sa.CheckConstraint("correct_option IS NULL OR correct_option BETWEEN 1 AND option_count",
                           name="choukai_question_correct_option"),
    )


class ChoukaiPdfExtraction(TimestampMixin, Base):
    """Deteksi file soal (PDF) untuk satu materi. Berjalan terpisah dari deteksi audio; hasilnya disimpan utuh
    lalu digabung ke soal berdasarkan Mondai + nomor (+ sub-soal), bukan urutan."""
    __tablename__ = "choukai_pdf_extractions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    exam_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("choukai_exams.id", ondelete="CASCADE"), nullable=False,
                                               unique=True)
    document_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("documents.id", ondelete="SET NULL"), comment="File PDF di S3 (tabel documents)")
    status: Mapped[str] = mapped_column(sa.String(16), nullable=False, default="queued")
    stage: Mapped[str | None] = mapped_column(sa.String(120))
    progress: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=0)
    page_from: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=1)
    page_to: Mapped[int | None] = mapped_column(sa.SmallInteger)
    listening_only: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True)
    engine: Mapped[str | None] = mapped_column(sa.String(64))
    result: Mapped[dict | None] = mapped_column(JSONB, comment="Halaman, soal, pilihan, kunci, koordinat, confidence")
    reconcile: Mapped[dict | None] = mapped_column(JSONB, comment="Ringkasan penggabungan dan ketidaksesuaian")
    error_message: Mapped[str | None] = mapped_column(sa.Text)
    started_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))

    __table_args__ = (
        sa.CheckConstraint(f"status IN {CHOUKAI_PDF_STATUSES}", name="choukai_pdf_status"),
    )


CHOUKAI_ATTEMPT_MODES = ("exam", "learning")
CHOUKAI_ATTEMPT_STATUSES = ("in_progress", "submitted")


class ChoukaiAttempt(TimestampMixin, Base):
    """Satu sesi Exam Mode atau Learning Mode. Posisi soal, batas waktu, dan hasil disimpan di sini."""
    __tablename__ = "choukai_attempts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    exam_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("choukai_exams.id", ondelete="CASCADE"), nullable=False)
    mode: Mapped[str] = mapped_column(sa.String(16), nullable=False)
    status: Mapped[str] = mapped_column(sa.String(16), nullable=False, default="in_progress")
    started_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), nullable=False,
                                                 server_default=sa.func.now())
    deadline_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True), comment="Exam Mode saja")
    submitted_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    current_question_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("choukai_questions.id", ondelete="SET NULL"), comment="Soal terakhir yang dibuka (lanjutkan)")
    total_questions: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=0)
    answered: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=0)
    correct: Mapped[int | None] = mapped_column(sa.SmallInteger)
    with_key: Mapped[int | None] = mapped_column(sa.SmallInteger)
    accuracy: Mapped[float | None] = mapped_column(sa.Float)
    result: Mapped[dict | None] = mapped_column(
        JSONB, comment="Salinan hasil saat submit, tetap ada walau struktur materi dideteksi ulang")

    __table_args__ = (
        sa.CheckConstraint(f"mode IN {CHOUKAI_ATTEMPT_MODES}", name="choukai_attempt_mode"),
        sa.CheckConstraint(f"status IN {CHOUKAI_ATTEMPT_STATUSES}", name="choukai_attempt_status"),
        sa.Index("ix_choukai_attempts_user_exam", "user_id", "exam_id", "started_at"),
        # Satu sesi berjalan per user, materi, dan mode (lanjutkan, bukan menggandakan)
        sa.Index("uq_choukai_attempts_active", "user_id", "exam_id", "mode", unique=True,
                 postgresql_where=sa.text("status = 'in_progress'")),
    )


class ChoukaiResponse(Base):
    """Jawaban per soal dalam satu sesi, disimpan otomatis setiap kali dipilih atau ditandai."""
    __tablename__ = "choukai_responses"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    attempt_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("choukai_attempts.id", ondelete="CASCADE"),
                                                  nullable=False)
    question_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("choukai_questions.id", ondelete="CASCADE"),
                                                   nullable=False, index=True)
    selected_option: Mapped[int | None] = mapped_column(sa.SmallInteger)
    is_marked: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=False, server_default=sa.false())
    is_correct: Mapped[bool | None] = mapped_column(sa.Boolean, comment="Diisi saat submit; NULL = belum/ tanpa kunci")
    answered_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(),
                                                 onupdate=sa.func.now(), nullable=False)

    __table_args__ = (
        sa.UniqueConstraint("attempt_id", "question_id", name="uq_choukai_responses_attempt_question"),
        sa.CheckConstraint("selected_option IS NULL OR selected_option BETWEEN 1 AND 6",
                           name="choukai_response_option"),
    )
