"""Aktivitas belajar: jawaban, ujian, bookmark, catatan, SRS, planner, AI tutor."""
import uuid
from datetime import date, datetime

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin
from app.models.enums import (
    ChatRole, CollectionSource, CollectionStatus, ContentOrigin, ExamKind, ExamStatus, LearningItemType, PlanItemKind, PracticeMode, StudyCardKind, VocabSource, str_enum,
)


class QuestionRevision(Base):
    """Riwayat perubahan soal (untuk fitur 'View question history')."""
    __tablename__ = "question_revisions"

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    question_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("questions.id", ondelete="CASCADE"), nullable=False, index=True)
    revision_no: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False)
    changed_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))
    change_note: Mapped[str | None] = mapped_column(sa.String(255))
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)

    __table_args__ = (sa.UniqueConstraint("question_id", "revision_no", name="uq_question_revisions_q_rev"),)


class ExamSession(TimestampMixin, Base):
    __tablename__ = "exam_sessions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[ExamKind] = mapped_column(str_enum(ExamKind, "exam_kind"), nullable=False)
    mode: Mapped[PracticeMode] = mapped_column(str_enum(PracticeMode, "practice_mode"), nullable=False)
    config: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    status: Mapped[ExamStatus] = mapped_column(str_enum(ExamStatus, "exam_status"), default=ExamStatus.IN_PROGRESS, nullable=False)
    time_limit_seconds: Mapped[int | None] = mapped_column(sa.Integer)
    started_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)
    submitted_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    total_questions: Mapped[int] = mapped_column(sa.Integer, default=0, nullable=False)
    correct_count: Mapped[int | None] = mapped_column(sa.Integer)
    estimated_result: Mapped[dict | None] = mapped_column(
        JSONB, comment="Estimasi performa latihan. BUKAN skor resmi JLPT."
    )

    __table_args__ = (sa.Index("ix_exam_sessions_user_started", "user_id", "started_at"),)


class ExamSessionQuestion(Base):
    __tablename__ = "exam_session_questions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("exam_sessions.id", ondelete="CASCADE"), nullable=False)
    question_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("questions.id", ondelete="RESTRICT"), nullable=False, index=True)
    position: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    section: Mapped[str | None] = mapped_column(sa.String(32))
    marked_for_review: Mapped[bool] = mapped_column(sa.Boolean, default=False, nullable=False)

    __table_args__ = (
        sa.UniqueConstraint("session_id", "position", name="uq_exam_session_questions_pos"),
        sa.UniqueConstraint("session_id", "question_id", name="uq_exam_session_questions_q"),
    )


class UserAnswer(Base):
    __tablename__ = "user_answers"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    question_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("questions.id", ondelete="CASCADE"), nullable=False)
    exam_session_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("exam_sessions.id", ondelete="SET NULL"), index=True)
    selected_option_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("question_options.id", ondelete="SET NULL"))
    is_correct: Mapped[bool] = mapped_column(sa.Boolean, nullable=False)
    time_spent_ms: Mapped[int | None] = mapped_column(sa.Integer)
    mode: Mapped[PracticeMode] = mapped_column(str_enum(PracticeMode, "practice_mode"), nullable=False)
    answered_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)

    __table_args__ = (
        sa.Index("ix_user_answers_user_answered", "user_id", "answered_at"),
        sa.Index("ix_user_answers_user_question", "user_id", "question_id"),
        sa.CheckConstraint("time_spent_ms IS NULL OR time_spent_ms >= 0", name="time_nonneg"),
    )


class Bookmark(Base):
    __tablename__ = "bookmarks"

    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    question_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True, index=True)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)


class StudyNote(TimestampMixin, Base):
    __tablename__ = "study_notes"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    question_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("questions.id", ondelete="CASCADE"), index=True)
    grammar_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("grammar_patterns.id", ondelete="CASCADE"), index=True)
    body: Mapped[str] = mapped_column(sa.Text, nullable=False)


class LearningProgress(Base):
    """Status SRS (SM-2) per item. Polimorfik (item_type, item_id) tanpa FK fisik: integritas
    dijaga di service layer. Trade-off ini dipilih agar satu jadwal review mencakup semua jenis item."""
    __tablename__ = "learning_progress"

    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    item_type: Mapped[LearningItemType] = mapped_column(str_enum(LearningItemType, "learning_item_type"), primary_key=True)
    item_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    ease_factor: Mapped[float] = mapped_column(sa.Float, default=2.5, nullable=False)
    interval_days: Mapped[int] = mapped_column(sa.Integer, default=0, nullable=False)
    repetitions: Mapped[int] = mapped_column(sa.Integer, default=0, nullable=False)
    due_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    last_reviewed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    correct_count: Mapped[int] = mapped_column(sa.Integer, default=0, nullable=False)
    incorrect_count: Mapped[int] = mapped_column(sa.Integer, default=0, nullable=False)

    __table_args__ = (sa.Index("ix_learning_progress_user_due", "user_id", "due_at"),)


class StudyPlan(TimestampMixin, Base):
    __tablename__ = "study_plans"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(sa.String(120), nullable=False)
    starts_on: Mapped[date] = mapped_column(sa.Date, nullable=False)
    ends_on: Mapped[date | None] = mapped_column(sa.Date)
    weekly_schedule: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False)
    is_active: Mapped[bool] = mapped_column(sa.Boolean, default=True, nullable=False)


class StudyPlanItem(Base):
    __tablename__ = "study_plan_items"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    plan_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("study_plans.id", ondelete="CASCADE"), nullable=False)
    scheduled_for: Mapped[date] = mapped_column(sa.Date, nullable=False)
    kind: Mapped[PlanItemKind] = mapped_column(str_enum(PlanItemKind, "plan_item_kind"), nullable=False)
    title: Mapped[str] = mapped_column(sa.String(160), nullable=False)
    target_count: Mapped[int | None] = mapped_column(sa.Integer)
    grammar_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("grammar_patterns.id", ondelete="SET NULL"))
    completed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))

    __table_args__ = (sa.Index("ix_study_plan_items_plan_date", "plan_id", "scheduled_for"),)


class AIConversation(TimestampMixin, Base):
    __tablename__ = "ai_conversations"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    question_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("questions.id", ondelete="SET NULL"))
    title: Mapped[str | None] = mapped_column(sa.String(160))
    provider: Mapped[str | None] = mapped_column(sa.String(32))
    model: Mapped[str | None] = mapped_column(sa.String(64))


class AIMessage(Base):
    __tablename__ = "ai_messages"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    conversation_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("ai_conversations.id", ondelete="CASCADE"), nullable=False)
    role: Mapped[ChatRole] = mapped_column(str_enum(ChatRole, "chat_role"), nullable=False)
    content: Mapped[str] = mapped_column(sa.Text, nullable=False)
    input_tokens: Mapped[int | None] = mapped_column(sa.Integer)
    output_tokens: Mapped[int | None] = mapped_column(sa.Integer)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)

    __table_args__ = (sa.Index("ix_ai_messages_conv_created", "conversation_id", "created_at"),)


class StudyCard(TimestampMixin, Base):
    """Buku kosakata dan kanji pribadi. Kartu disimpan dari pembahasan soal (AI) atau diketik user.
    Jadwal review memakai learning_progress dengan item_type vocabulary/kanji dan item_id = id kartu."""
    __tablename__ = "study_cards"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[StudyCardKind] = mapped_column(str_enum(StudyCardKind, "study_card_kind"), nullable=False)
    term: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    reading: Mapped[str] = mapped_column(sa.String(128), default="", nullable=False)
    meaning_id: Mapped[str] = mapped_column(sa.Text, nullable=False)
    details: Mapped[dict] = mapped_column(JSONB, default=dict, nullable=False,
                                          comment="Kosakata: example_ja, example_id, note_id. Kanji: onyomi, kunyomi, words")
    note: Mapped[str | None] = mapped_column(sa.Text)
    source_question_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("questions.id", ondelete="SET NULL"))
    origin: Mapped[ContentOrigin] = mapped_column(str_enum(ContentOrigin, "content_origin"), nullable=False)
    # Status belajar yang diatur user. Ini bukan tanda bahwa isinya sudah benar (itu origin=user).
    status: Mapped[CollectionStatus] = mapped_column(str_enum(CollectionStatus, "collection_status"),
                                                     default=CollectionStatus.NEW, server_default="new", nullable=False)
    bookmarked: Mapped[bool] = mapped_column(sa.Boolean, default=False, server_default=sa.false(), nullable=False)
    difficulty: Mapped[int | None] = mapped_column(sa.SmallInteger)
    tags: Mapped[list[str]] = mapped_column(ARRAY(sa.String(40)), default=list, server_default="{}", nullable=False)
    # Vocabulary Library: kaitan ke database JLPT (master), level, set pribadi, dan sumber (manual/otomatis).
    vocabulary_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("vocabulary.id", ondelete="SET NULL"))
    jlpt_level: Mapped[int | None] = mapped_column(sa.ForeignKey("jlpt_levels.level"))
    set_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("vocab_sets.id", ondelete="SET NULL"), index=True)
    vocab_source: Mapped[VocabSource] = mapped_column(str_enum(VocabSource, "vocab_source"), default=VocabSource.MANUAL,
                                                      server_default="manual", nullable=False)
    # Kanji Library: kaitan ke master kanji (progress per level N5-N1 dihitung lewat kanji.jlpt_level).
    kanji_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("kanji.id", ondelete="SET NULL"))

    __table_args__ = (
        sa.Index("uq_study_cards_user_vocabulary", "user_id", "vocabulary_id", unique=True,
                 postgresql_where=sa.text("vocabulary_id IS NOT NULL")),
        sa.Index("uq_study_cards_user_kanji", "user_id", "kanji_id", unique=True,
                 postgresql_where=sa.text("kanji_id IS NOT NULL")),
        sa.CheckConstraint("difficulty IS NULL OR difficulty BETWEEN 1 AND 5", name="difficulty_range"),
        sa.UniqueConstraint("user_id", "kind", "term", "reading", name="uq_study_cards_user_kind_term"),
        sa.Index("ix_study_cards_user_kind", "user_id", "kind"),
    )


class CardReview(Base):
    """Log setiap review flashcard (SM-2). Sumber riwayat belajar per hari, terpisah untuk kosakata dan kanji."""
    __tablename__ = "card_reviews"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    card_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("study_cards.id", ondelete="CASCADE"), nullable=False, index=True)
    kind: Mapped[StudyCardKind] = mapped_column(str_enum(StudyCardKind, "study_card_kind"), nullable=False)
    grade: Mapped[str] = mapped_column(sa.String(8), nullable=False, comment="again | hard | good | easy")
    quality: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, comment="Kualitas SM-2 0-5")
    interval_before: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    interval_after: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    ease_after: Mapped[float] = mapped_column(sa.Float, nullable=False)
    reviewed_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), nullable=False)

    __table_args__ = (
        sa.CheckConstraint("grade IN ('again','hard','good','easy')", name="grade_valid"),
        sa.CheckConstraint("quality BETWEEN 0 AND 5", name="quality_range"),
        sa.Index("ix_card_reviews_user_time", "user_id", "reviewed_at"),
    )


class KanjiNote(TimestampMixin, Base):
    """Penjelasan lengkap satu kanji per user (dibuat AI, berlabel perlu dicek). Data referensi (goresan, radikal,
    frekuensi) tidak disimpan di sini karena dibaca dari app/data/kanji_ref.json."""
    __tablename__ = "kanji_notes"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    character: Mapped[str] = mapped_column(sa.String(1), nullable=False)
    content: Mapped[dict] = mapped_column(JSONB, nullable=False)
    origin: Mapped[ContentOrigin] = mapped_column(str_enum(ContentOrigin, "content_origin"), nullable=False)
    llm_model: Mapped[str | None] = mapped_column(sa.String(64))
    prompt_version: Mapped[str | None] = mapped_column(sa.String(32))

    __table_args__ = (sa.UniqueConstraint("user_id", "character", name="uq_kanji_notes_user_char"),)


class CollectionContext(Base):
    """Tempat user menemukan kata/kanji yang dikoleksi: kalimat asli, terjemahan, dan sumbernya.
    Satu kartu (study_cards) bisa punya banyak konteks. Konteks tidak ikut terhapus saat isi kartu diperbarui."""
    __tablename__ = "collection_contexts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    card_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("study_cards.id", ondelete="CASCADE"), nullable=False, index=True)
    selected_text: Mapped[str] = mapped_column(sa.String(64), nullable=False, comment="Teks persis seperti yang diseleksi")
    sentence: Mapped[str | None] = mapped_column(sa.Text)
    sentence_reading: Mapped[str | None] = mapped_column(sa.Text, comment="Bacaan hiragana hasil analisis morfologi")
    translation_id: Mapped[str | None] = mapped_column(sa.Text)
    translation_origin: Mapped[ContentOrigin | None] = mapped_column(str_enum(ContentOrigin, "content_origin"))
    source_module: Mapped[CollectionSource] = mapped_column(str_enum(CollectionSource, "collection_source"), nullable=False)
    source_label: Mapped[str | None] = mapped_column(sa.String(200))
    question_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("questions.id", ondelete="SET NULL"))
    document_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("documents.id", ondelete="SET NULL"))
    note: Mapped[str | None] = mapped_column(sa.Text)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)

    __table_args__ = (sa.Index("ix_collection_contexts_user_created", "user_id", "created_at"),)
