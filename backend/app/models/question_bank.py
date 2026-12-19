"""Question Bank (Resources Studio, admin only): pusat pengelolaan hasil Content Studio yang sudah di-SAVE.

Alur kanonik:
  Content Studio (ekstraksi) -> review admin -> Save (SAVED) -> question_bank_records (satu per materi Content Studio)
  -> dua transfer independen: Learning Materials (Learning Center) dan Media Library (dashboard analitik).

Prinsip:
- Question Bank = source of truth pengelolaan. Soal TIDAK disalin: record menautkan learning_materials (yang menautkan
  dokumen/media sumber di S3 dan soal-soal hasil review). Rename/edit metadata tidak menyentuh file biner.
- Setiap perubahan menaikkan `version` dan menulis satu baris revisi (riwayat lengkap, tidak pernah dihapus).
- Transfer per tujuan disimpan di question_bank_transfers (satu baris per record per tujuan = status terkini),
  setiap percobaan dicatat di question_bank_transfer_events dengan idempotency key UNIQUE, sehingga retry dengan
  key yang sama tidak menggandakan apa pun.
- Bila sumber berubah setelah transfer (version record > source_version transfer), status tujuan menjadi OUTDATED
  sampai admin melakukan re-sync eksplisit.
"""
import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin

DESTINATIONS = ("learning_material", "media_library")
TRANSFER_STATUSES = ("not_transferred", "queued", "transferred", "failed", "outdated")


class QuestionBankFolder(TimestampMixin, Base):
    """Folder Question Bank (mendukung subfolder lewat parent_id). Hanya pengelompokan: tidak memindahkan file S3."""
    __tablename__ = "question_bank_folders"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    parent_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("question_bank_folders.id", ondelete="RESTRICT"), index=True)
    name: Mapped[str] = mapped_column(sa.String(80), nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))

    __table_args__ = (
        sa.CheckConstraint("parent_id IS NULL OR parent_id <> id", name="qb_folder_not_self_parent"),
        # Nama unik per induk (tanpa beda huruf besar/kecil). COALESCE agar folder akar juga unik.
        sa.Index("uq_qb_folders_parent_name",
                 sa.text("COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
                 sa.text("lower(name)"), unique=True),
    )


RECORD_KINDS = ("material", "collection")


class QuestionBankRecord(TimestampMixin, Base):
    """Record kanonik Question Bank.

    kind = material: satu per materi Content Studio (UNIQUE material_id => Save idempotent). Soalnya adalah soal yang
    sumbernya file materi itu (questions.source_document_id / audio_asset_id).
    kind = collection: wadah soal yang TIDAK berasal dari file (soal manual, soal contoh sistem, hasil migrasi
    question bank lama). Anggotanya ditautkan eksplisit lewat question_bank_record_questions. collection_key UNIQUE
    (mis. "manual:<owner_id>", "seed:system") membuat pembuatan wadah idempotent."""
    __tablename__ = "question_bank_records"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind: Mapped[str] = mapped_column(sa.String(16), nullable=False, default="material", server_default="material")
    material_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("learning_materials.id", ondelete="CASCADE"), unique=True)
    collection_key: Mapped[str | None] = mapped_column(sa.String(80), unique=True)
    title: Mapped[str | None] = mapped_column(sa.String(160), comment="Nama koleksi (kind=collection)")
    jlpt_level: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Level koleksi (kind=collection)")
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("users.id", ondelete="CASCADE"), comment="Pemilik soal koleksi; NULL = soal sistem")
    folder_id: Mapped[uuid.UUID | None] = mapped_column(
        sa.ForeignKey("question_bank_folders.id", ondelete="SET NULL"), index=True)
    status: Mapped[str] = mapped_column(sa.String(16), nullable=False, default="saved", server_default="saved")
    version: Mapped[int] = mapped_column(sa.Integer, nullable=False, default=1, server_default="1")
    content_fingerprint: Mapped[str | None] = mapped_column(
        sa.String(64))
    provenance: Mapped[dict] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=sa.text("'{}'::jsonb"))
    saved_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))
    saved_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))

    __table_args__ = (
        sa.CheckConstraint("status IN ('saved', 'archived')", name="qb_record_status"),
        sa.CheckConstraint("version >= 1", name="qb_record_version_positive"),
        sa.CheckConstraint("(kind = 'material' AND material_id IS NOT NULL) OR "
                           "(kind = 'collection' AND material_id IS NULL AND collection_key IS NOT NULL)",
                           name="qb_record_kind_source"),
        sa.CheckConstraint("jlpt_level IS NULL OR jlpt_level BETWEEN 1 AND 5", name="qb_record_level_range"),
    )


class QuestionBankRecordQuestion(Base):
    """Anggota record koleksi. Satu soal paling banyak di satu koleksi (PK question_id). Soal tidak disalin."""
    __tablename__ = "question_bank_record_questions"

    question_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True)
    record_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("question_bank_records.id", ondelete="CASCADE"), nullable=False, index=True)
    origin: Mapped[str] = mapped_column(sa.String(24), nullable=False, default="manual", server_default="manual",
                                        comment="manual | legacy_migration | choukai_import")
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)


class QuestionBankRevision(Base):
    """Riwayat revisi record (append-only). snapshot = metadata setelah perubahan, changes = {field: [lama, baru]}."""
    __tablename__ = "question_bank_revisions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    record_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("question_bank_records.id", ondelete="CASCADE"), nullable=False)
    version: Mapped[int] = mapped_column(sa.Integer, nullable=False)
    action: Mapped[str] = mapped_column(sa.String(32), nullable=False)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))
    changes: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default=sa.text("'{}'::jsonb"))
    snapshot: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict, server_default=sa.text("'{}'::jsonb"))
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)

    __table_args__ = (sa.Index("ix_qb_revisions_record_created", "record_id", "created_at"),)


class QuestionBankTransfer(Base):
    """Status transfer terkini satu record ke satu tujuan. snapshot = proyeksi yang dikirim (dipakai agregasi
    Media Library), tanpa teks soal, pilihan, kunci, pembahasan, atau transkrip."""
    __tablename__ = "question_bank_transfers"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    record_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("question_bank_records.id", ondelete="CASCADE"), nullable=False, index=True)
    destination: Mapped[str] = mapped_column(sa.String(24), nullable=False)
    status: Mapped[str] = mapped_column(sa.String(16), nullable=False, default="not_transferred",
                                        server_default="not_transferred")
    source_version: Mapped[int | None] = mapped_column(sa.Integer)
    snapshot: Mapped[dict | None] = mapped_column(JSONB)
    attempts: Mapped[int] = mapped_column(sa.Integer, nullable=False, default=0, server_default="0")
    last_error: Mapped[str | None] = mapped_column(sa.Text)
    transferred_by: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))
    transferred_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), server_default=sa.func.now(), onupdate=sa.func.now(), nullable=False)

    __table_args__ = (
        sa.UniqueConstraint("record_id", "destination", name="uq_qb_transfers_record_destination"),
        sa.CheckConstraint("destination IN ('learning_material', 'media_library')", name="qb_transfer_destination"),
        sa.CheckConstraint("status IN ('not_transferred', 'queued', 'transferred', 'failed', 'outdated')",
                           name="qb_transfer_status"),
        sa.Index("ix_qb_transfers_destination_status", "destination", "status"),
    )


class QuestionBankTransferEvent(Base):
    """Jejak audit setiap percobaan transfer/withdraw. idempotency_key UNIQUE: permintaan ulang dengan key yang sama
    mengembalikan hasil sebelumnya tanpa efek baru."""
    __tablename__ = "question_bank_transfer_events"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    transfer_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("question_bank_transfers.id", ondelete="CASCADE"), nullable=False, index=True)
    record_id: Mapped[uuid.UUID] = mapped_column(
        sa.ForeignKey("question_bank_records.id", ondelete="CASCADE"), nullable=False, index=True)
    destination: Mapped[str] = mapped_column(sa.String(24), nullable=False)
    action: Mapped[str] = mapped_column(sa.String(16), nullable=False)
    idempotency_key: Mapped[str | None] = mapped_column(sa.String(120), unique=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(sa.ForeignKey("users.id", ondelete="SET NULL"))
    from_status: Mapped[str | None] = mapped_column(sa.String(16))
    to_status: Mapped[str] = mapped_column(sa.String(16), nullable=False)
    source_version: Mapped[int | None] = mapped_column(sa.Integer)
    error: Mapped[str | None] = mapped_column(sa.Text)
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)
