"""Content Studio: kategori target import (multi-select 漢字/言葉/文法/読解/聴解) per materi

Hanya MENAMBAH satu kolom nullable. Tidak ada data yang dihapus atau diubah. Materi lama mendapat NULL
(= belum ada pilihan kategori, perilaku lama tetap).

Revision ID: c3a7d5e1f2b8
Revises: 948c9f9b4050
Create Date: 2026-12-18 00:10:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'c3a7d5e1f2b8'
down_revision: Union[str, Sequence[str], None] = '948c9f9b4050'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('learning_materials', sa.Column(
        'target_categories', postgresql.ARRAY(sa.String(length=16)), nullable=True,
        comment='Kategori target ekstraksi pilihan admin saat import (kanji/vocabulary/grammar/reading/listening). '
                'Target klasifikasi, bukan jaminan isi. NULL = belum dipilih'))


def downgrade() -> None:
    op.drop_column('learning_materials', 'target_categories')
