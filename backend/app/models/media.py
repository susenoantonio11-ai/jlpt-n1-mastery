"""Media Library: folder dan file audio/gambar milik user (mis. audio dan gambar soal 聴解)."""
import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin
from app.models.enums import MediaKind, str_enum


class MediaFolder(TimestampMixin, Base):
    """Folder bersama: berisi audio/gambar, dokumen import, dan soal Question Bank (questions.folder_id)."""
    __tablename__ = "media_folders"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("media_folders.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(sa.String(80), nullable=False)
    description: Mapped[str | None] = mapped_column(sa.String(255))
    jlpt_level: Mapped[int | None] = mapped_column(
        sa.SmallInteger, comment="Level JLPT folder (1-5) yang diisi user; NULL = campuran/belum diisi")

    __table_args__ = (
        sa.CheckConstraint("jlpt_level IS NULL OR jlpt_level BETWEEN 1 AND 5", name="media_folder_jlpt_level_range"),
    )


class MediaAsset(TimestampMixin, Base):
    __tablename__ = "media_assets"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    folder_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("media_folders.id", ondelete="SET NULL"), index=True)
    kind: Mapped[MediaKind] = mapped_column(str_enum(MediaKind, "media_kind"), nullable=False)
    title: Mapped[str] = mapped_column(sa.String(160), nullable=False)
    filename: Mapped[str] = mapped_column(sa.String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    size_bytes: Mapped[int] = mapped_column(sa.BigInteger, nullable=False)
    storage_backend: Mapped[str] = mapped_column(sa.String(16), nullable=False, comment="local | vercel_blob")  # juga "s3" (VPS Awan), komentar DB dibiarkan agar tanpa migrasi
    storage_key: Mapped[str] = mapped_column(sa.String(512), nullable=False)
    duration_seconds: Mapped[float | None] = mapped_column(sa.Float)
    transcript_ja: Mapped[str | None] = mapped_column(sa.Text, comment="Skrip audio (opsional), dari sumber atau diketik user")
    note: Mapped[str | None] = mapped_column(sa.String(255), comment="Catatan bebas, mis. sumber buku atau tahun")
    transcript_segments: Mapped[list | None] = mapped_column(JSONB, comment="[{start, end, speaker, text_ja}] detik")
    transcript_vocab: Mapped[list | None] = mapped_column(JSONB, comment="[{word, reading, meaning_id, note_id}]")
    transcript_origin: Mapped[str | None] = mapped_column(sa.String(16), comment="ai_generated | user")
    transcript_model: Mapped[str | None] = mapped_column(sa.String(64))

    __table_args__ = (sa.Index("ix_media_assets_owner_folder", "owner_id", "folder_id"),)
