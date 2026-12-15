"""transkripsi: status pengiriman job ke worker VPS (pola push + callback)

Revision ID: 5d2c7a91e4b3
Revises: 8390f7f05722
Create Date: 2026-12-15 00:00:00

Tambahan saja: tiga kolom nullable/default di transcription_jobs. Tidak mengubah data lama.
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = '5d2c7a91e4b3'
down_revision: Union[str, Sequence[str], None] = '8390f7f05722'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('transcription_jobs', sa.Column(
        'dispatched_at', sa.DateTime(timezone=True), nullable=True,
        comment='Kapan job terakhir diterima worker VPS (pola push), NULL = belum terkirim'))
    op.add_column('transcription_jobs', sa.Column(
        'dispatch_attempts', sa.SmallInteger(), nullable=False, server_default='0'))
    op.add_column('transcription_jobs', sa.Column(
        'last_dispatch_at', sa.DateTime(timezone=True), nullable=True,
        comment='Percobaan kirim terakhir (berhasil atau gagal)'))


def downgrade() -> None:
    op.drop_column('transcription_jobs', 'last_dispatch_at')
    op.drop_column('transcription_jobs', 'dispatch_attempts')
    op.drop_column('transcription_jobs', 'dispatched_at')
