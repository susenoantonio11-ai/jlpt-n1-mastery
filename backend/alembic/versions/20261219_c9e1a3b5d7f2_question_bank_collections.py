"""question bank: record koleksi untuk soal tanpa file sumber (penyatuan question bank lama)

Hanya MENAMBAH: kolom nullable di question_bank_records (kind, collection_key, title, jlpt_level, owner_id),
material_id menjadi nullable untuk kind=collection, dan tabel penaut question_bank_record_questions.
Tidak ada data yang diubah atau dihapus. Pengisian data lama dikerjakan skrip scripts.migrate_legacy_question_bank
(dry-run dulu, idempotent, manifest untuk rollback).
Rollback: alembic downgrade b7d2e4f6a8c1 (gagal bila sudah ada record koleksi; jalankan rollback skrip dulu).

Revision ID: c9e1a3b5d7f2
Revises: b7d2e4f6a8c1
Create Date: 2026-12-19 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'c9e1a3b5d7f2'
down_revision: Union[str, Sequence[str], None] = 'b7d2e4f6a8c1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('question_bank_records', sa.Column('kind', sa.String(length=16), server_default='material',
                                                     nullable=False))
    op.add_column('question_bank_records', sa.Column('collection_key', sa.String(length=80), nullable=True))
    op.add_column('question_bank_records', sa.Column('title', sa.String(length=160), nullable=True,
                                                     comment='Nama koleksi (kind=collection)'))
    op.add_column('question_bank_records', sa.Column('jlpt_level', sa.SmallInteger(), nullable=True,
                                                     comment='Level koleksi (kind=collection)'))
    op.add_column('question_bank_records', sa.Column('owner_id', postgresql.UUID(as_uuid=True), nullable=True,
                                                     comment='Pemilik soal koleksi; NULL = soal sistem'))
    op.create_foreign_key('fk_question_bank_records_owner_id_users', 'question_bank_records', 'users', ['owner_id'],
                          ['id'], ondelete='CASCADE')
    op.create_unique_constraint('uq_question_bank_records_collection_key', 'question_bank_records',
                                ['collection_key'])
    op.alter_column('question_bank_records', 'material_id', existing_type=postgresql.UUID(as_uuid=True),
                    nullable=True)
    op.create_check_constraint(
        'qb_record_kind_source', 'question_bank_records',
        "(kind = 'material' AND material_id IS NOT NULL) OR "
        "(kind = 'collection' AND material_id IS NULL AND collection_key IS NOT NULL)")
    op.create_check_constraint('qb_record_level_range', 'question_bank_records',
                               'jlpt_level IS NULL OR jlpt_level BETWEEN 1 AND 5')
    op.create_table(
        'question_bank_record_questions',
        sa.Column('question_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('record_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('origin', sa.String(length=24), server_default='manual', nullable=False,
                  comment='manual | legacy_migration | choukai_import'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['question_id'], ['questions.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['record_id'], ['question_bank_records.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('question_id'),
    )
    op.create_index('ix_question_bank_record_questions_record_id', 'question_bank_record_questions', ['record_id'])


def downgrade() -> None:
    op.drop_index('ix_question_bank_record_questions_record_id', table_name='question_bank_record_questions')
    op.drop_table('question_bank_record_questions')
    op.drop_constraint('qb_record_level_range', 'question_bank_records', type_='check')
    op.drop_constraint('qb_record_kind_source', 'question_bank_records', type_='check')
    op.alter_column('question_bank_records', 'material_id', existing_type=postgresql.UUID(as_uuid=True),
                    nullable=False)
    op.drop_constraint('uq_question_bank_records_collection_key', 'question_bank_records', type_='unique')
    op.drop_constraint('fk_question_bank_records_owner_id_users', 'question_bank_records', type_='foreignkey')
    op.drop_column('question_bank_records', 'owner_id')
    op.drop_column('question_bank_records', 'jlpt_level')
    op.drop_column('question_bank_records', 'title')
    op.drop_column('question_bank_records', 'collection_key')
    op.drop_column('question_bank_records', 'kind')
