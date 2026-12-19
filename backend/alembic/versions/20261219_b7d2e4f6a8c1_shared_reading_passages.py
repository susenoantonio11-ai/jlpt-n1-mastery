"""reading_passages: bacaan bersama 読解 disimpan sekali, soal ditautkan lewat passage_id

Hanya MENAMBAH: satu tabel baru + kolom nullable di extracted_questions dan questions. Tidak ada data lama yang
diubah atau dihapus (questions.passage_ja tetap utuh sebagai snapshot). Penautan data lama dikerjakan terpisah oleh
skrip app.scripts.link_shared_passages (dry-run dulu, idempotent, bisa di-rollback).
Rollback: alembic downgrade a1f3c5e7b9d2 (kolom + tabel baru dihapus, passage_ja lama tetap ada).

Revision ID: b7d2e4f6a8c1
Revises: a1f3c5e7b9d2
Create Date: 2026-12-19 10:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'b7d2e4f6a8c1'
down_revision: Union[str, Sequence[str], None] = 'a1f3c5e7b9d2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'reading_passages',
        sa.Column('id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('owner_id', postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column('job_id', postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column('source_document_id', postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column('passage_key', sa.String(length=24), nullable=True, comment='Id screening di dalam job, mis. P9'),
        sa.Column('jlpt_level', sa.SmallInteger(), nullable=True),
        sa.Column('section', sa.String(length=16), server_default='reading', nullable=False),
        sa.Column('role', sa.String(length=24), server_default='reading', nullable=False,
                  comment='reading | text_grammar | possible_reading'),
        sa.Column('title', sa.String(length=200), nullable=True),
        sa.Column('passage_text', sa.Text(), nullable=False),
        sa.Column('passage_order', sa.Integer(), nullable=True, comment='Urutan bacaan di dokumen'),
        sa.Column('page_start', sa.Integer(), nullable=True),
        sa.Column('page_end', sa.Integer(), nullable=True),
        sa.Column('source_refs', postgresql.JSONB(astext_type=sa.Text()), server_default='[]', nullable=False,
                  comment='[{unit, line, page, bbox?}] potongan sumber teks bacaan'),
        sa.Column('features', postgresql.JSONB(astext_type=sa.Text()), nullable=True,
                  comment='chars, sentences, paragraphs, cues'),
        sa.Column('ocr_confidence', sa.Float(), nullable=True),
        sa.Column('review_status', sa.String(length=16), server_default='needs_review', nullable=False,
                  comment='needs_review | reviewed'),
        sa.Column('review_flags', postgresql.JSONB(astext_type=sa.Text()), server_default='[]', nullable=False,
                  comment='Kode alasan Needs Review, mis. passage_boundary_uncertain'),
        sa.Column('text_edited', sa.Boolean(), server_default=sa.false(), nullable=False,
                  comment='Teks sudah diedit admin: screening ulang tidak menimpanya'),
        sa.Column('origin', sa.String(length=16), server_default='screening', nullable=False,
                  comment='screening | ai_dedupe | legacy_backfill | split | manual'),
        sa.Column('reviewed_by', postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column('reviewed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("review_status IN ('needs_review','reviewed')", name='reading_passage_review_status'),
        sa.CheckConstraint('page_start IS NULL OR page_end IS NULL OR page_end >= page_start',
                           name='reading_passage_page_range'),
        sa.ForeignKeyConstraint(['owner_id'], ['users.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['job_id'], ['extraction_jobs.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['source_document_id'], ['documents.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['reviewed_by'], ['users.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_reading_passages_owner_id', 'reading_passages', ['owner_id'])
    op.create_index('ix_reading_passages_job_id', 'reading_passages', ['job_id'])
    op.create_index('ix_reading_passages_source_document_id', 'reading_passages', ['source_document_id'])
    op.create_index('uq_reading_passages_job_key', 'reading_passages', ['job_id', 'passage_key'], unique=True,
                    postgresql_where=sa.text('job_id IS NOT NULL AND passage_key IS NOT NULL'))

    op.add_column('extracted_questions', sa.Column('passage_id', postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column('extracted_questions', sa.Column('question_order', sa.SmallInteger(), nullable=True,
                                                   comment='Urutan soal di dalam bacaan (1..N)'))
    op.add_column('extracted_questions', sa.Column(
        'passage_link_source', sa.String(length=16), nullable=True,
        comment='screening | admin. Tautan dari admin tidak diubah screening ulang'))
    op.create_foreign_key('fk_extracted_questions_passage', 'extracted_questions', 'reading_passages',
                          ['passage_id'], ['id'], ondelete='SET NULL')
    op.create_index('ix_extracted_questions_passage_id', 'extracted_questions', ['passage_id'])

    op.add_column('questions', sa.Column('passage_id', postgresql.UUID(as_uuid=True), nullable=True))
    op.add_column('questions', sa.Column('question_order', sa.SmallInteger(), nullable=True,
                                         comment='Urutan soal di dalam bacaan (1..N)'))
    op.add_column('questions', sa.Column('source_question_number', sa.String(length=16), nullable=True,
                                         comment='Nomor soal tercetak di dokumen'))
    op.create_foreign_key('fk_questions_passage', 'questions', 'reading_passages', ['passage_id'], ['id'],
                          ondelete='SET NULL')
    op.create_index('ix_questions_passage_id', 'questions', ['passage_id'])


def downgrade() -> None:
    op.drop_index('ix_questions_passage_id', table_name='questions')
    op.drop_constraint('fk_questions_passage', 'questions', type_='foreignkey')
    op.drop_column('questions', 'source_question_number')
    op.drop_column('questions', 'question_order')
    op.drop_column('questions', 'passage_id')
    op.drop_index('ix_extracted_questions_passage_id', table_name='extracted_questions')
    op.drop_constraint('fk_extracted_questions_passage', 'extracted_questions', type_='foreignkey')
    op.drop_column('extracted_questions', 'passage_link_source')
    op.drop_column('extracted_questions', 'question_order')
    op.drop_column('extracted_questions', 'passage_id')
    op.drop_index('uq_reading_passages_job_key', table_name='reading_passages')
    op.drop_index('ix_reading_passages_source_document_id', table_name='reading_passages')
    op.drop_index('ix_reading_passages_job_id', table_name='reading_passages')
    op.drop_index('ix_reading_passages_owner_id', table_name='reading_passages')
    op.drop_table('reading_passages')
