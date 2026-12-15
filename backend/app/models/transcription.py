"""AI Transcription & Topic Segmentation untuk Media Library.

Alur: user membuat job (transcription_jobs, status queued) -> worker eksternal (faster-whisper, di luar
Vercel) mengklaim job dari tabel ini dengan SELECT ... FOR UPDATE SKIP LOCKED -> worker menyimpan
transcripts + transcript_segments + transcript_topics + topic_segments dalam satu transaksi.

Semua tabel terhubung ke media_assets (ON DELETE CASCADE) sehingga transkrip ikut terhapus bila file
sumbernya dihapus, dan tidak pernah ada transkrip yatim. File media tidak pernah diduplikasi.
"""
import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin
from app.models.enums import TranscriptionStatus, str_enum

TRANSCRIPTION_LANGUAGES = ("auto", "id", "ja")


class TranscriptionJob(TimestampMixin, Base):
    __tablename__ = "transcription_jobs"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    media_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("media_assets.id", ondelete="CASCADE"), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    status: Mapped[TranscriptionStatus] = mapped_column(
        str_enum(TranscriptionStatus, "transcription_status"), nullable=False, default=TranscriptionStatus.QUEUED)
    progress: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=0)
    stage_message: Mapped[str | None] = mapped_column(sa.String(160), comment="Keterangan tahap untuk UI")
    language: Mapped[str] = mapped_column(sa.String(8), nullable=False, default="auto",
                                          comment="auto | id | ja (pilihan user)")
    detected_language: Mapped[str | None] = mapped_column(sa.String(8), comment="Bahasa dominan hasil deteksi")
    model_name: Mapped[str] = mapped_column(sa.String(32), nullable=False, default="small")
    enable_topics: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=True)
    error_message: Mapped[str | None] = mapped_column(sa.Text)
    attempts: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=0)
    max_attempts: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=3)
    cancel_requested: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=False)
    available_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), nullable=False,
                                                   server_default=sa.func.now(),
                                                   comment="Job baru boleh diklaim setelah waktu ini (backoff retry)")
    worker_id: Mapped[str | None] = mapped_column(sa.String(80))
    dispatched_at: Mapped[datetime | None] = mapped_column(
        sa.DateTime(timezone=True), comment="Kapan job terakhir diterima worker VPS (pola push), NULL = belum terkirim")
    dispatch_attempts: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=0, server_default="0")
    last_dispatch_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True),
                                                              comment="Percobaan kirim terakhir (berhasil atau gagal)")
    heartbeat_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    metrics: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default=sa.text("'{}'::jsonb"),
                                          comment="Durasi tahap, RAM puncak, CPU, versi model")

    __table_args__ = (
        sa.CheckConstraint("progress BETWEEN 0 AND 100", name="transcription_job_progress_range"),
        sa.CheckConstraint("language IN ('auto', 'id', 'ja')", name="transcription_job_language"),
        sa.CheckConstraint("detected_language IS NULL OR detected_language IN ('id', 'ja', 'mixed', 'other')",
                           name="transcription_job_detected_language"),
        sa.CheckConstraint("attempts >= 0 AND max_attempts BETWEEN 1 AND 10", name="transcription_job_attempts"),
        sa.Index("ix_transcription_jobs_media_created", "media_id", "created_at"),
        sa.Index("ix_transcription_jobs_user", "user_id"),
        # Antrean worker: hanya job queued, urut waktu tersedia
        sa.Index("ix_transcription_jobs_queue", "available_at", postgresql_where=sa.text("status = 'queued'")),
        # Idempotensi: satu media hanya boleh punya satu job aktif
        sa.Index("uq_transcription_jobs_active_media", "media_id", unique=True,
                 postgresql_where=sa.text("status IN ('queued', 'extracting', 'transcribing', 'segmenting')")),
    )


class Transcript(TimestampMixin, Base):
    __tablename__ = "transcripts"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    media_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("media_assets.id", ondelete="CASCADE"), nullable=False)
    job_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("transcription_jobs.id", ondelete="CASCADE"),
                                              nullable=False, unique=True)
    language: Mapped[str] = mapped_column(sa.String(8), nullable=False, comment="id | ja | mixed | other")
    full_text: Mapped[str] = mapped_column(sa.Text, nullable=False, default="")
    processing_metadata: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict,
                                                      server_default=sa.text("'{}'::jsonb"))

    __table_args__ = (sa.Index("ix_transcripts_media", "media_id"),)


class TranscriptSegment(Base):
    __tablename__ = "transcript_segments"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    transcript_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("transcripts.id", ondelete="CASCADE"), nullable=False)
    sequence_number: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    start_time: Mapped[float] = mapped_column(sa.Float, nullable=False)
    end_time: Mapped[float] = mapped_column(sa.Float, nullable=False)
    text: Mapped[str] = mapped_column(sa.Text, nullable=False)
    original_text: Mapped[str | None] = mapped_column(sa.Text, comment="Teks asli model bila user mengedit")
    language: Mapped[str | None] = mapped_column(sa.String(8))
    confidence: Mapped[float | None] = mapped_column(sa.Float, comment="0-1, rata-rata probabilitas kata dari model")
    updated_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(),
                                                 onupdate=sa.func.now(), nullable=False)

    __table_args__ = (
        sa.UniqueConstraint("transcript_id", "sequence_number", name="uq_transcript_segments_seq"),
        sa.CheckConstraint("start_time >= 0 AND end_time >= start_time", name="transcript_segment_time"),
        sa.CheckConstraint("confidence IS NULL OR (confidence >= 0 AND confidence <= 1)",
                           name="transcript_segment_confidence"),
        sa.Index("ix_transcript_segments_time", "transcript_id", "start_time"),
    )


class TranscriptTopic(Base):
    __tablename__ = "transcript_topics"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    transcript_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("transcripts.id", ondelete="CASCADE"), nullable=False)
    sequence_number: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    title: Mapped[str] = mapped_column(sa.String(200), nullable=False)
    summary: Mapped[str] = mapped_column(sa.Text, nullable=False, default="")
    keywords: Mapped[list] = mapped_column(JSONB, nullable=False, default=list, server_default=sa.text("'[]'::jsonb"))
    start_time: Mapped[float] = mapped_column(sa.Float, nullable=False)
    end_time: Mapped[float] = mapped_column(sa.Float, nullable=False)
    title_edited: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=False)
    summary_edited: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, default=False)
    boundary_score: Mapped[float | None] = mapped_column(sa.Float, comment="Skor kedalaman batas topik (awal topik)")
    updated_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(),
                                                 onupdate=sa.func.now(), nullable=False)

    __table_args__ = (
        # DEFERRABLE agar gabung/pisah topik bisa menomori ulang dalam satu transaksi
        sa.UniqueConstraint("transcript_id", "sequence_number", name="uq_transcript_topics_seq",
                            deferrable=True, initially="DEFERRED"),
        sa.CheckConstraint("start_time >= 0 AND end_time >= start_time", name="transcript_topic_time"),
        sa.Index("ix_transcript_topics_time", "transcript_id", "start_time"),
    )


class TopicSegment(Base):
    __tablename__ = "topic_segments"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    topic_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("transcript_topics.id", ondelete="CASCADE"), nullable=False)
    segment_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("transcript_segments.id", ondelete="CASCADE"),
                                                  nullable=False)
    sequence_number: Mapped[int] = mapped_column(sa.Integer, nullable=False)

    __table_args__ = (
        # Topik mempartisi transkrip: satu segmen hanya milik satu topik
        sa.UniqueConstraint("segment_id", name="uq_topic_segments_segment"),
        sa.UniqueConstraint("topic_id", "sequence_number", name="uq_topic_segments_seq",
                            deferrable=True, initially="DEFERRED"),
        sa.Index("ix_topic_segments_topic", "topic_id"),
    )
