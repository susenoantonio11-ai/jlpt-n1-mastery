"""Learning Materials: penghubung file nyata (Document Import / Media Library) ke Learning Center.

Satu baris per file sumber. Baris ini TIDAK menyalin file, soal, atau transkrip: isi selalu dibaca langsung dari
documents / media_assets / questions / transcripts. Yang disimpan di sini hanya hal milik user untuk materi itu:
level JLPT yang dikonfirmasi user, posisi belajar terakhir (resume), dan catatan belajar.

Content Studio (admin) menambahkan siklus terbit di baris yang sama: publish_status, judul/deskripsi/kategori yang
dikurasi admin, dan paket multi-file lewat learning_material_assets (file tambahan dengan peran, tanpa menyalin file).
Materi berstatus published terlihat oleh semua user yang login. Progres dan catatan user yang BUKAN pemilik disimpan
di learning_material_user_states agar baris milik admin tidak tertimpa.

Registrasi idempotent: document_id dan media_asset_id masing-masing UNIQUE, jadi INSERT ... ON CONFLICT DO NOTHING
aman diulang (retry upload, sinkronisasi saat daftar dibuka) tanpa membuat duplikat.
"""
import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin


class LearningMaterial(TimestampMixin, Base):
    __tablename__ = "learning_materials"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    source_kind: Mapped[str] = mapped_column(sa.String(16), nullable=False, comment="document | media")
    document_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("documents.id", ondelete="CASCADE"), unique=True)
    media_asset_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("media_assets.id", ondelete="CASCADE"), unique=True)
    jlpt_level: Mapped[int | None] = mapped_column(
        sa.SmallInteger, comment="Level yang dikonfirmasi user untuk materi ini. NULL = ikut level folder")
    progress: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default=sa.text("'{}'::jsonb"),
                                           comment="{view, position, total, session_id} posisi belajar terakhir")
    notes: Mapped[str | None] = mapped_column(sa.Text, comment="Catatan belajar pribadi untuk materi ini")
    last_opened_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    # ---- Content Studio (kurasi admin). Default draft: upload/worker TIDAK PERNAH menerbitkan otomatis.
    publish_status: Mapped[str] = mapped_column(
        sa.String(16), nullable=False, default="draft", server_default="draft", index=True,
        comment="draft | published | unpublished | archived (hanya diubah admin lewat Content Studio)")
    title: Mapped[str | None] = mapped_column(sa.String(160), comment="Judul kurasi admin; NULL = nama file sumber")
    description: Mapped[str | None] = mapped_column(sa.Text)
    category: Mapped[str | None] = mapped_column(
        sa.String(16), comment="Kategori yang dipilih admin; NULL = dihitung dari soal sumber")
    language: Mapped[str | None] = mapped_column(sa.String(8), comment="Bahasa materi, mis. ja / id / en")
    source_note: Mapped[str | None] = mapped_column(sa.String(255), comment="Sumber materi (buku, tahun, penerbit)")
    published_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    published_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))
    target_categories: Mapped[list[str] | None] = mapped_column(
        ARRAY(sa.String(16)),
        comment="Kategori target ekstraksi pilihan admin saat import (kanji/vocabulary/grammar/reading/listening). "
                "Target klasifikasi, bukan jaminan isi. NULL = belum dipilih")

    __table_args__ = (
        sa.CheckConstraint("publish_status IN ('draft', 'published', 'unpublished', 'archived')",
                           name="learning_material_publish_status"),
        sa.CheckConstraint("category IS NULL OR category IN ('kanji', 'vocabulary', 'grammar', 'reading', 'listening')",
                           name="learning_material_category"),
        sa.CheckConstraint("source_kind IN ('document', 'media')", name="learning_material_source_kind"),
        sa.CheckConstraint("(document_id IS NOT NULL)::int + (media_asset_id IS NOT NULL)::int = 1",
                           name="learning_material_one_source"),
        sa.CheckConstraint("(source_kind = 'document') = (document_id IS NOT NULL)", name="learning_material_kind_match"),
        sa.CheckConstraint("jlpt_level IS NULL OR jlpt_level BETWEEN 1 AND 5", name="learning_material_level_range"),
    )


ASSET_ROLES = ("primary_audio", "question_document", "answer_key", "transcript", "reference", "video_source")


class LearningMaterialAsset(Base):
    """File tambahan sebuah paket materi (mis. audio + PDF soal + PDF kunci). Hanya relasi, file tidak disalin.
    Sumber utama materi tetap di learning_materials.document_id / media_asset_id."""
    __tablename__ = "learning_material_assets"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    material_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("learning_materials.id", ondelete="CASCADE"), nullable=False, index=True)
    document_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("documents.id", ondelete="CASCADE"), index=True)
    media_asset_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("media_assets.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(sa.String(24), nullable=False)
    position: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, default=0, server_default="0")
    created_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)

    __table_args__ = (
        sa.CheckConstraint("(document_id IS NOT NULL)::int + (media_asset_id IS NOT NULL)::int = 1",
                           name="learning_material_asset_one_source"),
        sa.CheckConstraint("role IN ('primary_audio', 'question_document', 'answer_key', 'transcript', 'reference', "
                           "'video_source')", name="learning_material_asset_role"),
        sa.UniqueConstraint("material_id", "document_id", name="uq_learning_material_assets_document"),
        sa.UniqueConstraint("material_id", "media_asset_id", name="uq_learning_material_assets_media"),
    )


class LearningMaterialUserState(Base):
    """Progres dan catatan belajar user pada materi published milik orang lain (satu baris per user per materi)."""
    __tablename__ = "learning_material_user_states"

    user_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    material_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("learning_materials.id", ondelete="CASCADE"), primary_key=True, index=True)
    progress: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default=sa.text("'{}'::jsonb"))
    notes: Mapped[str | None] = mapped_column(sa.Text)
    last_opened_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now(), onupdate=sa.func.now(), nullable=False)
