"""Question Bank workflow: folder, record kanonik, revisi, transfer ke Learning Materials / Media Library

Hanya MENAMBAH lima tabel baru. Tidak ada kolom atau data lama yang diubah atau dihapus.
Backfill materi yang sudah published dilakukan aplikasi secara idempotent (question_bank_service.backfill),
bukan di migrasi, agar bisa dijalankan dry-run dan dicatat di audit log.

Rollback: alembic downgrade c3a7d5e1f2b8 (menghapus lima tabel ini saja; learning_materials, soal, file tetap utuh).

Revision ID: e4b9a2c6d8f1
Revises: c3a7d5e1f2b8
Create Date: 2026-12-18 12:30:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'e4b9a2c6d8f1'
down_revision: Union[str, Sequence[str], None] = 'c3a7d5e1f2b8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

UUID = postgresql.UUID(as_uuid=True)
JSONB = postgresql.JSONB()
NOW = sa.text('now()')
EMPTY = sa.text("'{}'::jsonb")


def upgrade() -> None:
    op.create_table(
        'question_bank_folders',
        sa.Column('id', UUID, primary_key=True),
        sa.Column('parent_id', UUID, sa.ForeignKey('question_bank_folders.id', ondelete='RESTRICT')),
        sa.Column('name', sa.String(80), nullable=False),
        sa.Column('created_by', UUID, sa.ForeignKey('users.id', ondelete='SET NULL')),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.CheckConstraint('parent_id IS NULL OR parent_id <> id', name='qb_folder_not_self_parent'),
    )
    op.create_index('ix_question_bank_folders_parent_id', 'question_bank_folders', ['parent_id'])
    op.execute("CREATE UNIQUE INDEX uq_qb_folders_parent_name ON question_bank_folders "
               "(COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name))")

    op.create_table(
        'question_bank_records',
        sa.Column('id', UUID, primary_key=True),
        sa.Column('material_id', UUID, sa.ForeignKey('learning_materials.id', ondelete='CASCADE'), nullable=False,
                  unique=True),
        sa.Column('folder_id', UUID, sa.ForeignKey('question_bank_folders.id', ondelete='SET NULL')),
        sa.Column('status', sa.String(16), nullable=False, server_default='saved'),
        sa.Column('version', sa.Integer, nullable=False, server_default='1'),
        sa.Column('content_fingerprint', sa.String(64)),
        sa.Column('provenance', JSONB, nullable=False, server_default=EMPTY),
        sa.Column('saved_by', UUID, sa.ForeignKey('users.id', ondelete='SET NULL')),
        sa.Column('saved_at', sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.Column('updated_by', UUID, sa.ForeignKey('users.id', ondelete='SET NULL')),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.CheckConstraint("status IN ('saved', 'archived')", name='qb_record_status'),
        sa.CheckConstraint('version >= 1', name='qb_record_version_positive'),
    )
    op.create_index('ix_question_bank_records_folder_id', 'question_bank_records', ['folder_id'])

    op.create_table(
        'question_bank_revisions',
        sa.Column('id', UUID, primary_key=True),
        sa.Column('record_id', UUID, sa.ForeignKey('question_bank_records.id', ondelete='CASCADE'), nullable=False),
        sa.Column('version', sa.Integer, nullable=False),
        sa.Column('action', sa.String(32), nullable=False),
        sa.Column('actor_id', UUID, sa.ForeignKey('users.id', ondelete='SET NULL')),
        sa.Column('changes', JSONB, nullable=False, server_default=EMPTY),
        sa.Column('snapshot', JSONB, nullable=False, server_default=EMPTY),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=NOW, nullable=False),
    )
    op.create_index('ix_qb_revisions_record_created', 'question_bank_revisions', ['record_id', 'created_at'])

    op.create_table(
        'question_bank_transfers',
        sa.Column('id', UUID, primary_key=True),
        sa.Column('record_id', UUID, sa.ForeignKey('question_bank_records.id', ondelete='CASCADE'), nullable=False),
        sa.Column('destination', sa.String(24), nullable=False),
        sa.Column('status', sa.String(16), nullable=False, server_default='not_transferred'),
        sa.Column('source_version', sa.Integer),
        sa.Column('snapshot', JSONB),
        sa.Column('attempts', sa.Integer, nullable=False, server_default='0'),
        sa.Column('last_error', sa.Text),
        sa.Column('transferred_by', UUID, sa.ForeignKey('users.id', ondelete='SET NULL')),
        sa.Column('transferred_at', sa.DateTime(timezone=True)),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=NOW, nullable=False),
        sa.UniqueConstraint('record_id', 'destination', name='uq_qb_transfers_record_destination'),
        sa.CheckConstraint("destination IN ('learning_material', 'media_library')", name='qb_transfer_destination'),
        sa.CheckConstraint("status IN ('not_transferred', 'queued', 'transferred', 'failed', 'outdated')",
                           name='qb_transfer_status'),
    )
    op.create_index('ix_question_bank_transfers_record_id', 'question_bank_transfers', ['record_id'])
    op.create_index('ix_qb_transfers_destination_status', 'question_bank_transfers', ['destination', 'status'])

    op.create_table(
        'question_bank_transfer_events',
        sa.Column('id', UUID, primary_key=True),
        sa.Column('transfer_id', UUID, sa.ForeignKey('question_bank_transfers.id', ondelete='CASCADE'), nullable=False),
        sa.Column('record_id', UUID, sa.ForeignKey('question_bank_records.id', ondelete='CASCADE'), nullable=False),
        sa.Column('destination', sa.String(24), nullable=False),
        sa.Column('action', sa.String(16), nullable=False),
        sa.Column('idempotency_key', sa.String(120), unique=True),
        sa.Column('actor_id', UUID, sa.ForeignKey('users.id', ondelete='SET NULL')),
        sa.Column('from_status', sa.String(16)),
        sa.Column('to_status', sa.String(16), nullable=False),
        sa.Column('source_version', sa.Integer),
        sa.Column('error', sa.Text),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=NOW, nullable=False),
    )
    op.create_index('ix_question_bank_transfer_events_transfer_id', 'question_bank_transfer_events', ['transfer_id'])
    op.create_index('ix_question_bank_transfer_events_record_id', 'question_bank_transfer_events', ['record_id'])


def downgrade() -> None:
    op.drop_table('question_bank_transfer_events')
    op.drop_table('question_bank_transfers')
    op.drop_table('question_bank_revisions')
    op.drop_table('question_bank_records')
    op.execute('DROP INDEX IF EXISTS uq_qb_folders_parent_name')
    op.drop_table('question_bank_folders')
