"""Konten belajar: dokumen, ekstraksi, soal, grammar, kosakata, kanji, tag."""
import uuid
from datetime import datetime

import sqlalchemy as sa
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin
from app.models.enums import (
    AnswerOrigin, Category, CollectionStatus, ContentOrigin, DocumentStatus, ExplanationKind, GrammarLevelSource,
    GrammarRelationType, ImportTarget, JobStatus, ReviewStatus, SourceType, VerificationStatus, str_enum,
)

EMBEDDING_DIM = 1024  # disesuaikan dengan model embedding yang dipilih di Phase 4

question_code_seq = sa.Sequence("question_code_seq", start=1)
grammar_code_seq = sa.Sequence("grammar_code_seq", start=1)


class Document(TimestampMixin, Base):
    __tablename__ = "documents"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    original_filename: Mapped[str] = mapped_column(sa.String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(sa.String(127), nullable=False)
    size_bytes: Mapped[int] = mapped_column(sa.BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    storage_key: Mapped[str] = mapped_column(sa.String(512), nullable=False, unique=True)
    storage_backend: Mapped[str] = mapped_column(sa.String(16), nullable=False, server_default="local",
                                                 comment="local | vercel_blob")
    page_count: Mapped[int | None] = mapped_column(sa.Integer)
    folder_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("media_folders.id", ondelete="SET NULL"), index=True)
    status: Mapped[DocumentStatus] = mapped_column(str_enum(DocumentStatus, "document_status"), default=DocumentStatus.UPLOADED, nullable=False)
    rights_confirmed: Mapped[bool] = mapped_column(sa.Boolean, default=False, nullable=False, comment="User menyatakan berhak memakai materi ini")
    deleted_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))

    __table_args__ = (sa.UniqueConstraint("owner_id", "sha256", name="uq_documents_owner_sha256"),)


class ExtractionJob(TimestampMixin, Base):
    __tablename__ = "extraction_jobs"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    document_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("documents.id", ondelete="CASCADE"), nullable=False, index=True)
    status: Mapped[JobStatus] = mapped_column(str_enum(JobStatus, "job_status"), default=JobStatus.QUEUED, nullable=False, index=True)
    progress_pct: Mapped[int] = mapped_column(sa.SmallInteger, default=0, nullable=False)
    raw_text: Mapped[str | None] = mapped_column(sa.Text, comment="Teks hasil ekstraksi/OCR apa adanya (dipertahankan)")
    pages: Mapped[list | None] = mapped_column(JSONB, comment="[{page, text, ocr_confidence}]")
    ocr_engine: Mapped[str | None] = mapped_column(sa.String(64))
    llm_provider: Mapped[str | None] = mapped_column(sa.String(32))
    llm_model: Mapped[str | None] = mapped_column(sa.String(64))
    prompt_version: Mapped[str | None] = mapped_column(sa.String(32))
    engine: Mapped[str] = mapped_column(sa.String(16), nullable=False, server_default="ai",
                                        comment="ai (LLM) | rule (deteksi pola tanpa AI)")
    target: Mapped[ImportTarget] = mapped_column(str_enum(ImportTarget, "import_target"), nullable=False,
                                                 server_default="questions", default=ImportTarget.QUESTIONS, index=True,
                                                 comment="questions (bank soal) | grammar (Grammar Library)")
    cursor: Mapped[int] = mapped_column(sa.Integer, nullable=False, server_default="0",
                                        comment="Indeks unit (halaman/potongan) berikutnya yang diproses")
    meta: Mapped[dict | None] = mapped_column(JSONB, comment="Kunci jawaban terdeteksi, peringatan, statistik")
    error_message: Mapped[str | None] = mapped_column(sa.Text)
    started_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))

    __table_args__ = (sa.CheckConstraint("progress_pct BETWEEN 0 AND 100", name="progress_range"),)


class ReadingPassage(TimestampMixin, Base):
    """Bacaan bersama (Shared Passage) 読解: teks bacaan disimpan SATU KALI, semua soal yang merujuknya ditautkan lewat
    passage_id (kandidat import di extracted_questions dan soal tersimpan di questions). Jumlah soal per bacaan dinamis.
    File asli (PDF/gambar) tetap di object storage; tabel ini hanya teks + metadata + provenance."""
    __tablename__ = "reading_passages"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    job_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("extraction_jobs.id", ondelete="SET NULL"), index=True)
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("documents.id", ondelete="SET NULL"),
                                                                 index=True)
    passage_key: Mapped[str | None] = mapped_column(sa.String(24), comment="Id screening di dalam job, mis. P9")
    jlpt_level: Mapped[int | None] = mapped_column(sa.SmallInteger)
    section: Mapped[str] = mapped_column(sa.String(16), nullable=False, server_default="reading", default="reading")
    role: Mapped[str] = mapped_column(sa.String(24), nullable=False, server_default="reading", default="reading",
                                      comment="reading | text_grammar | possible_reading")
    title: Mapped[str | None] = mapped_column(sa.String(200))
    passage_text: Mapped[str] = mapped_column(sa.Text, nullable=False)
    passage_order: Mapped[int | None] = mapped_column(sa.Integer, comment="Urutan bacaan di dokumen")
    page_start: Mapped[int | None] = mapped_column(sa.Integer)
    page_end: Mapped[int | None] = mapped_column(sa.Integer)
    source_refs: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default="[]",
                                              comment="[{unit, line, page, bbox?}] potongan sumber teks bacaan")
    features: Mapped[dict | None] = mapped_column(JSONB, comment="chars, sentences, paragraphs, cues")
    ocr_confidence: Mapped[float | None] = mapped_column(sa.Float)
    review_status: Mapped[str] = mapped_column(sa.String(16), nullable=False, server_default="needs_review",
                                               default="needs_review", comment="needs_review | reviewed")
    review_flags: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default="[]",
                                               comment="Kode alasan Needs Review, mis. passage_boundary_uncertain")
    text_edited: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=False, server_default=sa.false(),
                                              comment="Teks sudah diedit admin: screening ulang tidak menimpanya")
    origin: Mapped[str] = mapped_column(sa.String(16), nullable=False, server_default="screening", default="screening",
                                        comment="screening | ai_dedupe | legacy_backfill | split | manual")
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))
    reviewed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    deleted_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))

    __table_args__ = (
        sa.Index("uq_reading_passages_job_key", "job_id", "passage_key", unique=True,
                 postgresql_where=sa.text("job_id IS NOT NULL AND passage_key IS NOT NULL")),
        sa.CheckConstraint("review_status IN ('needs_review','reviewed')", name="reading_passage_review_status"),
        sa.CheckConstraint("page_start IS NULL OR page_end IS NULL OR page_end >= page_start",
                           name="reading_passage_page_range"),
    )


class ExtractedQuestion(TimestampMixin, Base):
    """Kandidat soal hasil deteksi AI. Belum masuk bank soal sebelum di-approve user."""
    __tablename__ = "extracted_questions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    job_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("extraction_jobs.id", ondelete="CASCADE"), nullable=False, index=True)
    sequence_no: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    page_number: Mapped[int | None] = mapped_column(sa.Integer)
    source_excerpt: Mapped[str] = mapped_column(sa.Text, nullable=False, comment="Potongan teks asli dari dokumen")
    detected: Mapped[dict] = mapped_column(JSONB, nullable=False, comment="Struktur hasil AI (sudah divalidasi skema)")
    edited: Mapped[dict | None] = mapped_column(JSONB, comment="Versi setelah diedit user")
    answer_origin: Mapped[AnswerOrigin] = mapped_column(str_enum(AnswerOrigin, "answer_origin"), default=AnswerOrigin.UNKNOWN, nullable=False)
    confidence: Mapped[float | None] = mapped_column(sa.Float)
    uncertain_spans: Mapped[list | None] = mapped_column(JSONB, comment="Rentang OCR dengan confidence rendah")
    review_status: Mapped[ReviewStatus] = mapped_column(str_enum(ReviewStatus, "review_status"), default=ReviewStatus.PENDING, nullable=False)
    reviewed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    question_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("questions.id", ondelete="SET NULL"))
    passage_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("reading_passages.id", ondelete="SET NULL"),
                                                         index=True)
    question_order: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Urutan soal di dalam bacaan (1..N)")
    passage_link_source: Mapped[str | None] = mapped_column(
        sa.String(16), comment="screening | admin. Tautan dari admin tidak diubah screening ulang")

    __table_args__ = (
        sa.UniqueConstraint("job_id", "sequence_no", name="uq_extracted_questions_job_seq"),
        sa.CheckConstraint("confidence IS NULL OR (confidence >= 0 AND confidence <= 1)", name="confidence_range"),
    )


class Question(TimestampMixin, Base):
    """Konten ASLI soal. Pengayaan (furigana, terjemahan, penjelasan) ada di question_explanations."""
    __tablename__ = "questions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(
        sa.String(16), nullable=False, unique=True,
        server_default=sa.text("'Q-' || lpad(nextval('question_code_seq')::text, 6, '0')"),
    )
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("users.id", ondelete="CASCADE"), index=True,
        comment="NULL = soal contoh milik sistem, terlihat oleh semua user",
    )
    category: Mapped[Category] = mapped_column(str_enum(Category, "category"), nullable=False)
    question_type: Mapped[str | None] = mapped_column(sa.String(48), comment="mis. kanji_reading, fill_blank, paraphrase, comprehension")
    prompt_ja: Mapped[str | None] = mapped_column(sa.Text, comment="Instruksi soal, mis. ＿＿の言葉の読み方として最もよいもの")
    stem_ja: Mapped[str] = mapped_column(sa.Text, nullable=False)
    target_text: Mapped[str | None] = mapped_column(sa.String(64), comment="Bagian bergaris bawah yang diuji")
    # Bacaan milik soal ini saja (data lama tetap utuh). Soal yang tertaut bacaan bersama memakai passage_id.
    passage_ja: Mapped[str | None] = mapped_column(sa.Text)
    passage_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("reading_passages.id", ondelete="SET NULL"),
                                                         index=True)
    question_order: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Urutan soal di dalam bacaan (1..N)")
    source_question_number: Mapped[str | None] = mapped_column(sa.String(16), comment="Nomor soal tercetak di dokumen")
    audio_storage_key: Mapped[str | None] = mapped_column(sa.String(512))
    audio_asset_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("media_assets.id", ondelete="SET NULL"))
    folder_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("media_folders.id", ondelete="SET NULL"), index=True)
    audio_start_ms: Mapped[int | None] = mapped_column(
        sa.Integer, comment="Awal klip di audio master (audio_asset_id); NULL = putar seluruh file")
    audio_end_ms: Mapped[int | None] = mapped_column(sa.Integer, comment="Akhir klip di audio master")
    choukai_question_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("choukai_questions.id", ondelete="SET NULL"),
        comment="Soal hasil publish materi Choukai (satu baris per soal Choukai)")
    image_asset_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("media_assets.id", ondelete="SET NULL"))
    difficulty: Mapped[int] = mapped_column(sa.SmallInteger, default=3, nullable=False)
    answer_origin: Mapped[AnswerOrigin] = mapped_column(str_enum(AnswerOrigin, "answer_origin"), default=AnswerOrigin.UNKNOWN, nullable=False)
    verification_status: Mapped[VerificationStatus] = mapped_column(
        str_enum(VerificationStatus, "verification_status"), default=VerificationStatus.UNVERIFIED, nullable=False
    )
    source_type: Mapped[SourceType] = mapped_column(str_enum(SourceType, "source_type"), nullable=False)
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("documents.id", ondelete="SET NULL"), index=True)
    source_page: Mapped[int | None] = mapped_column(sa.Integer)
    created_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))
    deleted_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    needs_classification: Mapped[bool] = mapped_column(
        sa.Boolean, nullable=False, default=False, server_default=sa.false(),
        comment="Kategori hasil import belum yakin; hilang setelah user menyimpan soal")
    embedding: Mapped[list[float] | None] = mapped_column(Vector(EMBEDDING_DIM))

    options: Mapped[list["QuestionOption"]] = relationship(
        back_populates="question", cascade="all, delete-orphan", order_by="QuestionOption.position"
    )
    passage: Mapped["ReadingPassage | None"] = relationship(lazy="selectin")

    @property
    def effective_passage_ja(self) -> str | None:
        """Teks bacaan yang dilihat learner/admin: bacaan bersama bila tertaut (satu sumber, edit sekali berlaku ke
        semua soal), selain itu passage_ja milik soal (data lama tetap terbaca)."""
        p = self.passage
        if p is not None and p.deleted_at is None and p.passage_text:
            from app.services.underline import plain
            return plain(p.passage_text)
        return self.passage_ja
    grammar_patterns: Mapped[list["GrammarPattern"]] = relationship(secondary="question_grammar", back_populates="questions")

    __table_args__ = (
        sa.CheckConstraint("difficulty BETWEEN 1 AND 5", name="difficulty_range"),
        sa.CheckConstraint("audio_start_ms IS NULL OR (audio_start_ms >= 0 AND audio_end_ms > audio_start_ms)",
                           name="audio_clip_range"),
        sa.Index("uq_questions_choukai_question", "choukai_question_id", unique=True,
                 postgresql_where=sa.text("choukai_question_id IS NOT NULL")),
        sa.Index("ix_questions_category_difficulty", "category", "difficulty"),
        sa.Index("ix_questions_stem_trgm", "stem_ja", postgresql_using="gin", postgresql_ops={"stem_ja": "gin_trgm_ops"}),
    )


class QuestionOption(Base):
    __tablename__ = "question_options"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    question_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("questions.id", ondelete="CASCADE"), nullable=False)
    position: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False)
    text_ja: Mapped[str] = mapped_column(sa.Text, nullable=False)
    is_correct: Mapped[bool] = mapped_column(sa.Boolean, default=False, nullable=False)

    question: Mapped[Question] = relationship(back_populates="options")

    __table_args__ = (
        sa.UniqueConstraint("question_id", "position", name="uq_question_options_question_position"),
        # Maksimal satu jawaban benar per soal
        sa.Index("uq_question_options_one_correct", "question_id", unique=True, postgresql_where=sa.text("is_correct")),
    )


class QuestionExplanation(TimestampMixin, Base):
    """Pengayaan per soal. Setiap baris menyimpan asal (origin) dan status verifikasi."""
    __tablename__ = "question_explanations"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    question_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("questions.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[ExplanationKind] = mapped_column(str_enum(ExplanationKind, "explanation_kind"), nullable=False)
    language: Mapped[str] = mapped_column(sa.String(8), default="id", nullable=False)
    content: Mapped[dict] = mapped_column(JSONB, nullable=False, comment="Struktur sesuai kind, divalidasi skema Pydantic")
    origin: Mapped[ContentOrigin] = mapped_column(str_enum(ContentOrigin, "content_origin"), nullable=False)
    verification_status: Mapped[VerificationStatus] = mapped_column(
        str_enum(VerificationStatus, "verification_status"), default=VerificationStatus.UNVERIFIED, nullable=False
    )
    llm_model: Mapped[str | None] = mapped_column(sa.String(64))
    prompt_version: Mapped[str | None] = mapped_column(sa.String(32))
    created_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))

    __table_args__ = (sa.UniqueConstraint("question_id", "kind", "language", name="uq_question_explanations_q_kind_lang"),)


def _default_normalized(ctx) -> str:
    from app.services.grammar_norm import normalize
    return normalize(ctx.get_current_parameters().get("pattern"))


def _default_romaji(ctx) -> str | None:
    from app.services.romaji import to_romaji
    reading = ctx.get_current_parameters().get("reading")
    return to_romaji(reading) if reading else None


class GrammarPattern(TimestampMixin, Base):
    """Pola grammar. owner_id NULL = pola contoh sistem (terlihat semua user, tidak bisa diedit user).
    owner_id terisi = pola milik user (hasil import dokumen atau tambah manual).

    Level JLPT selalu perkiraan (JLPT tidak punya daftar grammar resmi sejak 2010): asalnya disimpan di
    level_source, keyakinannya di level_confidence, dan level_needs_review menandai yang perlu dicek.
    field_origin mencatat asal tiap kolom isi (source | ai_generated | user | analyzer)."""
    __tablename__ = "grammar_patterns"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(
        sa.String(16), nullable=False, unique=True,
        server_default=sa.text("'G-' || lpad(nextval('grammar_code_seq')::text, 4, '0')"),
    )
    owner_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), index=True,
                                                       comment="NULL = pola contoh milik sistem")
    pattern: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    normalized: Mapped[str] = mapped_column(sa.String(64), nullable=False, default=_default_normalized,
                                            comment="Bentuk ternormalisasi untuk deteksi duplikat")
    reading: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    romaji: Mapped[str | None] = mapped_column(sa.String(128), default=_default_romaji)
    category: Mapped[str | None] = mapped_column(sa.String(48))
    meaning_id: Mapped[str] = mapped_column(sa.Text, nullable=False)
    meaning_en: Mapped[str | None] = mapped_column(sa.Text)
    explanation_id: Mapped[str | None] = mapped_column(sa.Text)
    explanation_en: Mapped[str | None] = mapped_column(sa.Text)
    formation: Mapped[str] = mapped_column(sa.Text, nullable=False, server_default="")
    connections: Mapped[str | None] = mapped_column(sa.Text, comment="Jenis kata yang disambung (N, V-te, i-adj, ...)")
    usage_notes: Mapped[str | None] = mapped_column(sa.Text)
    formality: Mapped[str | None] = mapped_column(sa.String(64))
    nuance: Mapped[str | None] = mapped_column(sa.Text)
    common_mistakes: Mapped[str | None] = mapped_column(sa.Text)
    exam_tips: Mapped[str | None] = mapped_column(sa.Text)
    similar: Mapped[list] = mapped_column(JSONB, default=list, nullable=False, server_default="[]",
                                          comment="[{pattern, difference_id}]")
    examples: Mapped[list] = mapped_column(JSONB, default=list, nullable=False,
                                           comment="[{ja, reading, id, en, origin, translation_origin}]")
    sources: Mapped[list] = mapped_column(JSONB, default=list, nullable=False, server_default="[]",
                                          comment="[{document_id, filename, page, section, excerpt}] hanya dari dokumen nyata")
    field_origin: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False, server_default="{}")
    jlpt_level: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False)
    level_source: Mapped[GrammarLevelSource] = mapped_column(
        str_enum(GrammarLevelSource, "grammar_level_source"), nullable=False, server_default="seed",
        default=GrammarLevelSource.SEED)
    level_confidence: Mapped[float | None] = mapped_column(sa.Float)
    level_needs_review: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, server_default=sa.false(), default=False)
    difficulty: Mapped[int | None] = mapped_column(sa.SmallInteger)
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("documents.id", ondelete="SET NULL"), index=True)
    origin: Mapped[ContentOrigin] = mapped_column(str_enum(ContentOrigin, "content_origin"), nullable=False)
    verification_status: Mapped[VerificationStatus] = mapped_column(
        str_enum(VerificationStatus, "verification_status"), default=VerificationStatus.UNVERIFIED, nullable=False
    )
    embedding: Mapped[list[float] | None] = mapped_column(Vector(EMBEDDING_DIM))

    questions: Mapped[list[Question]] = relationship(secondary="question_grammar", back_populates="grammar_patterns")

    __table_args__ = (
        sa.CheckConstraint("jlpt_level BETWEEN 1 AND 5", name="jlpt_level_range"),
        sa.CheckConstraint("difficulty IS NULL OR difficulty BETWEEN 1 AND 5", name="grammar_difficulty_range"),
        sa.CheckConstraint("level_confidence IS NULL OR (level_confidence >= 0 AND level_confidence <= 1)",
                           name="grammar_level_confidence_range"),
        # Satu pola ternormalisasi per pemilik, dan satu per data sistem
        sa.Index("uq_grammar_patterns_system_norm", "normalized", unique=True, postgresql_where=sa.text("owner_id IS NULL")),
        sa.Index("uq_grammar_patterns_owner_norm", "owner_id", "normalized", unique=True,
                 postgresql_where=sa.text("owner_id IS NOT NULL")),
        sa.Index("ix_grammar_patterns_level", "jlpt_level"),
    )


class GrammarUserState(TimestampMixin, Base):
    """Status belajar per user untuk satu pola (juga untuk pola sistem yang tidak boleh diedit user):
    status, favorit, catatan pribadi, contoh dan sumber tambahan, terakhir dipelajari."""
    __tablename__ = "grammar_user_states"

    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    grammar_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("grammar_patterns.id", ondelete="CASCADE"), primary_key=True,
                                                  index=True)
    status: Mapped[CollectionStatus] = mapped_column(str_enum(CollectionStatus, "collection_status"), nullable=False,
                                                     default=CollectionStatus.NEW, server_default="new")
    favorite: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=False, server_default=sa.false())
    note: Mapped[str | None] = mapped_column(sa.Text)
    extra_examples: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")
    extra_sources: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")
    last_studied_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))

    __table_args__ = (sa.Index("ix_grammar_user_states_user_status", "user_id", "status"),)


class ExtractedGrammar(TimestampMixin, Base):
    """Kandidat pola grammar hasil import dokumen. Belum masuk library sebelum di-approve user."""
    __tablename__ = "extracted_grammar"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    job_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("extraction_jobs.id", ondelete="CASCADE"), nullable=False, index=True)
    sequence_no: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    page_number: Mapped[int | None] = mapped_column(sa.Integer)
    section: Mapped[str | None] = mapped_column(sa.String(200))
    source_excerpt: Mapped[str] = mapped_column(sa.Text, nullable=False, comment="Potongan teks asli dari dokumen")
    normalized: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    detected: Mapped[dict] = mapped_column(JSONB, nullable=False, comment="Hasil tahap 1 (isi dari dokumen)")
    enrichment: Mapped[dict | None] = mapped_column(JSONB, comment="Hasil tahap 2 (pengayaan AI)")
    enrich_status: Mapped[str] = mapped_column(sa.String(16), nullable=False, server_default="pending",
                                               comment="pending | done | failed | skipped")
    edited: Mapped[dict | None] = mapped_column(JSONB, comment="Versi setelah diedit user")
    confidence: Mapped[float | None] = mapped_column(sa.Float, comment="Keyakinan bahwa ini pola grammar")
    level: Mapped[int | None] = mapped_column(sa.SmallInteger)
    level_source: Mapped[GrammarLevelSource | None] = mapped_column(str_enum(GrammarLevelSource, "grammar_level_source"))
    level_confidence: Mapped[float | None] = mapped_column(sa.Float)
    level_needs_review: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True, server_default=sa.true())
    review_status: Mapped[ReviewStatus] = mapped_column(str_enum(ReviewStatus, "review_status"), default=ReviewStatus.PENDING,
                                                        nullable=False)
    action: Mapped[str | None] = mapped_column(sa.String(16), comment="create | update | add_examples | add_source | skip")
    reviewed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    grammar_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("grammar_patterns.id", ondelete="SET NULL"))

    __table_args__ = (
        sa.UniqueConstraint("job_id", "sequence_no", name="uq_extracted_grammar_job_seq"),
        sa.UniqueConstraint("job_id", "normalized", name="uq_extracted_grammar_job_norm"),
        sa.CheckConstraint("level IS NULL OR level BETWEEN 1 AND 5", name="extracted_grammar_level_range"),
        sa.CheckConstraint("confidence IS NULL OR (confidence >= 0 AND confidence <= 1)", name="extracted_grammar_conf_range"),
        sa.CheckConstraint("enrich_status IN ('pending','done','failed','skipped')", name="extracted_grammar_enrich_status"),
        sa.CheckConstraint("action IS NULL OR action IN ('create','update','add_examples','add_source','skip')",
                           name="extracted_grammar_action"),
    )


class GrammarRelation(Base):
    __tablename__ = "grammar_relations"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    from_grammar_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("grammar_patterns.id", ondelete="CASCADE"), nullable=False, index=True)
    to_grammar_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("grammar_patterns.id", ondelete="CASCADE"), nullable=False, index=True)
    relation_type: Mapped[GrammarRelationType] = mapped_column(str_enum(GrammarRelationType, "grammar_relation_type"), nullable=False)
    note_id: Mapped[str | None] = mapped_column(sa.Text, comment="Penjelasan perbedaan (Bahasa Indonesia)")

    __table_args__ = (
        sa.UniqueConstraint("from_grammar_id", "to_grammar_id", "relation_type", name="uq_grammar_relations_pair_type"),
        sa.CheckConstraint("from_grammar_id <> to_grammar_id", name="no_self_relation"),
    )


question_grammar = sa.Table(
    "question_grammar", Base.metadata,
    sa.Column("question_id", sa.ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True),
    sa.Column("grammar_id", sa.ForeignKey("grammar_patterns.id", ondelete="CASCADE"), primary_key=True, index=True),
)


class JlptLevel(Base):
    """Level JLPT N5-N1 (1 = N1). Tabel acuan kecil agar set kosakata punya relasi level yang jelas."""
    __tablename__ = "jlpt_levels"

    level: Mapped[int] = mapped_column(sa.SmallInteger, primary_key=True, autoincrement=False)
    code: Mapped[str] = mapped_column(sa.String(4), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(sa.String(80), nullable=False)

    __table_args__ = (sa.CheckConstraint("level BETWEEN 1 AND 5", name="level_range"),)


class VocabSet(Base):
    """Kelompok kosakata per level. owner_id NULL = set database JLPT (sistem, 100 kata per set).
    owner_id terisi = set pribadi user untuk koleksinya sendiri."""
    __tablename__ = "vocab_sets"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"))
    level: Mapped[int] = mapped_column(sa.ForeignKey("jlpt_levels.level"), nullable=False)
    number: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    title: Mapped[str | None] = mapped_column(sa.String(120))
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)

    __table_args__ = (
        sa.CheckConstraint("number >= 1", name="number_positive"),
        sa.Index("uq_vocab_sets_system_level_number", "level", "number", unique=True,
                 postgresql_where=sa.text("owner_id IS NULL")),
        sa.Index("uq_vocab_sets_owner_level_number", "owner_id", "level", "number", unique=True,
                 postgresql_where=sa.text("owner_id IS NOT NULL")),
    )


class Vocabulary(TimestampMixin, Base):
    """Database kosakata JLPT (master, milik sistem). Daftar kata dan level berasal dari daftar terbuka
    (perkiraan, bukan resmi), arti Inggris dari JMdict. Arti Indonesia hanya diisi AI (berlabel) atau kosong."""
    __tablename__ = "vocabulary"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    lemma: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    reading: Mapped[str] = mapped_column(sa.String(128), nullable=False)
    romaji: Mapped[str | None] = mapped_column(sa.String(160))
    meaning_id: Mapped[str | None] = mapped_column(sa.Text)
    meaning_id_origin: Mapped[ContentOrigin | None] = mapped_column(str_enum(ContentOrigin, "meaning_id_origin"))
    meanings_en: Mapped[list[str]] = mapped_column(ARRAY(sa.Text), default=list, server_default="{}", nullable=False)
    part_of_speech: Mapped[str | None] = mapped_column(sa.String(32), comment="Kategori utama (kelas kata ringkas)")
    pos: Mapped[list[str]] = mapped_column(ARRAY(sa.String(20)), default=list, server_default="{}", nullable=False)
    jlpt_level: Mapped[int | None] = mapped_column(sa.ForeignKey("jlpt_levels.level"))
    level_source: Mapped[str] = mapped_column(sa.String(32), default="waller_list", server_default="waller_list",
                                              nullable=False, comment="Asal level. Selalu perkiraan, JLPT tidak merilis daftar resmi")
    freq_rank: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Pita frekuensi JMdict (nf01 = paling sering)")
    jmdict_seq: Mapped[int | None] = mapped_column(sa.Integer)
    set_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("vocab_sets.id", ondelete="SET NULL"), index=True)
    position: Mapped[int | None] = mapped_column(sa.SmallInteger)
    llm_model: Mapped[str | None] = mapped_column(sa.String(64))
    origin: Mapped[ContentOrigin] = mapped_column(str_enum(ContentOrigin, "content_origin"), nullable=False)

    __table_args__ = (
        sa.UniqueConstraint("lemma", "reading", name="uq_vocabulary_lemma_reading"),
        sa.Index("ix_vocabulary_level_set_pos", "jlpt_level", "set_id", "position"),
    )


class VocabExample(Base):
    """Contoh kalimat untuk kosakata master. source=tatoeba: kalimat + terjemahan Inggris dari Tanaka Corpus.
    Bacaan hiragana dari analisis morfologi (bisa keliru). Terjemahan Indonesia dari AI (berlabel) atau kosong."""
    __tablename__ = "vocab_examples"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    vocabulary_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("vocabulary.id", ondelete="CASCADE"), nullable=False, index=True)
    position: Mapped[int] = mapped_column(sa.SmallInteger, default=1, nullable=False)
    sentence_ja: Mapped[str] = mapped_column(sa.Text, nullable=False)
    sentence_reading: Mapped[str | None] = mapped_column(sa.Text)
    translation_en: Mapped[str | None] = mapped_column(sa.Text)
    translation_id: Mapped[str | None] = mapped_column(sa.Text)
    translation_id_origin: Mapped[ContentOrigin | None] = mapped_column(str_enum(ContentOrigin, "content_origin"))
    source: Mapped[str] = mapped_column(sa.String(20), nullable=False)
    source_ref: Mapped[str | None] = mapped_column(sa.String(64))

    __table_args__ = (
        sa.CheckConstraint("source IN ('tatoeba', 'ai', 'user')", name="source_kind"),
        sa.UniqueConstraint("vocabulary_id", "position", name="uq_vocab_examples_vocab_pos"),
    )


question_vocabulary = sa.Table(
    "question_vocabulary", Base.metadata,
    sa.Column("question_id", sa.ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True),
    sa.Column("vocabulary_id", sa.ForeignKey("vocabulary.id", ondelete="CASCADE"), primary_key=True, index=True),
)


class Kanji(Base):
    """Master kanji (milik sistem) untuk Kanji Library per level JLPT. Data faktual dari KANJIDIC2, level dari daftar
    Jonathan Waller (perkiraan komunitas, bukan resmi). jlpt_level NULL = di luar daftar Waller (tidak dikarang).
    Arti Indonesia tidak ada di sumber terbuka: diisi AI (meaning_id_origin=ai_generated, perlu dicek) atau user.
    Bacaan, arti, contoh, dan level per sumber ada di tabel kanji_* (app/models/kanji_library.py)."""
    __tablename__ = "kanji"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    character: Mapped[str] = mapped_column(sa.String(1), nullable=False, unique=True)
    onyomi: Mapped[list[str]] = mapped_column(ARRAY(sa.String(16)), default=list, nullable=False)
    kunyomi: Mapped[list[str]] = mapped_column(ARRAY(sa.String(16)), default=list, nullable=False)
    meaning_id: Mapped[str | None] = mapped_column(sa.Text)
    meaning_id_origin: Mapped[ContentOrigin | None] = mapped_column(str_enum(ContentOrigin, "meaning_id_origin"))
    meanings_en: Mapped[list[str]] = mapped_column(ARRAY(sa.Text), default=list, server_default="{}", nullable=False)
    stroke_count: Mapped[int | None] = mapped_column(sa.SmallInteger)
    jlpt_level: Mapped[int | None] = mapped_column(sa.ForeignKey("jlpt_levels.level"))
    level_source: Mapped[str | None] = mapped_column(sa.String(32), comment="waller = daftar J. Waller (perkiraan). NULL bila tanpa level")
    old_jlpt_level: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Level tes lama 1-4 (KANJIDIC2), pembanding saja")
    position: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Urutan dalam level (frekuensi, lalu goresan)")
    category: Mapped[str | None] = mapped_column(sa.String(12), comment="jouyou | jinmeiyou | other")
    grade: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Kelas KANJIDIC2: 1-6 SD, 8 jouyou SMP, 9-10 jinmeiyou")
    frequency: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Peringkat frekuensi koran KANJIDIC2 (1-2500)")
    radical_number: Mapped[int | None] = mapped_column(sa.SmallInteger)
    radical: Mapped[str | None] = mapped_column(sa.String(4))
    radical_name: Mapped[str | None] = mapped_column(sa.String(48))
    validation_status: Mapped[str] = mapped_column(sa.String(16), default="verified", server_default="verified", nullable=False)
    issues: Mapped[list[str]] = mapped_column(ARRAY(sa.String(40)), default=list, server_default="{}", nullable=False)
    notes: Mapped[list[str]] = mapped_column(ARRAY(sa.Text), default=list, server_default="{}", nullable=False)
    origin: Mapped[ContentOrigin] = mapped_column(str_enum(ContentOrigin, "content_origin"), default=ContentOrigin.SOURCE,
                                                  server_default="source", nullable=False)
    updated_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(),
                                                 onupdate=sa.func.now(), nullable=False)

    __table_args__ = (
        sa.CheckConstraint("stroke_count IS NULL OR stroke_count BETWEEN 1 AND 64", name="stroke_count_range"),
        sa.CheckConstraint("category IS NULL OR category IN ('jouyou', 'jinmeiyou', 'other')", name="category_valid"),
        sa.CheckConstraint("validation_status IN ('verified', 'needs_review', 'incomplete')", name="validation_status_valid"),
        sa.CheckConstraint("(jlpt_level IS NULL) = (level_source IS NULL)", name="level_has_source"),
        sa.CheckConstraint("old_jlpt_level IS NULL OR old_jlpt_level BETWEEN 1 AND 4", name="old_level_range"),
        sa.CheckConstraint("char_length(character) = 1", name="single_character"),
        sa.Index("ix_kanji_level_position", "jlpt_level", "position"),
        sa.Index("ix_kanji_stroke_count", "stroke_count"),
        sa.Index("ix_kanji_frequency", "frequency"),
    )


question_kanji = sa.Table(
    "question_kanji", Base.metadata,
    sa.Column("question_id", sa.ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True),
    sa.Column("kanji_id", sa.ForeignKey("kanji.id", ondelete="CASCADE"), primary_key=True, index=True),
)


class Tag(Base):
    __tablename__ = "tags"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name: Mapped[str] = mapped_column(sa.String(48), nullable=False)

    __table_args__ = (sa.UniqueConstraint("owner_id", "name", name="uq_tags_owner_name"),)


question_tags = sa.Table(
    "question_tags", Base.metadata,
    sa.Column("question_id", sa.ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True),
    sa.Column("tag_id", sa.ForeignKey("tags.id", ondelete="CASCADE"), primary_key=True, index=True),
)
