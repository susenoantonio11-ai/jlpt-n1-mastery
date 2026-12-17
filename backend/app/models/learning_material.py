"""Learning Materials: penghubung file nyata (Document Import / Media Library) ke Learning Center.

Satu baris per file sumber. Baris ini TIDAK menyalin file, soal, atau transkrip: isi selalu dibaca langsung dari
documents / media_assets / questions / transcripts. Yang disimpan di sini hanya hal milik user untuk materi itu:
level JLPT yang dikonfirmasi user, posisi belajar terakhir (resume), dan catatan belajar.

Registrasi idempotent: document_id dan media_asset_id masing-masing UNIQUE, jadi INSERT ... ON CONFLICT DO NOTHING
aman diulang (retry upload, sinkronisasi saat daftar dibuka) tanpa membuat duplikat.
"""
import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID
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

    __table_args__ = (
        sa.CheckConstraint("source_kind IN ('document', 'media')", name="learning_material_source_kind"),
        sa.CheckConstraint("(document_id IS NOT NULL)::int + (media_asset_id IS NOT NULL)::int = 1",
                           name="learning_material_one_source"),
        sa.CheckConstraint("(source_kind = 'document') = (document_id IS NOT NULL)", name="learning_material_kind_match"),
        sa.CheckConstraint("jlpt_level IS NULL OR jlpt_level BETWEEN 1 AND 5", name="learning_material_level_range"),
    )
