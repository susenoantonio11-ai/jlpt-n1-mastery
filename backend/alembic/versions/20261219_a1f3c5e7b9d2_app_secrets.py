"""app_secrets: API key AI yang diisi admin, disimpan terenkripsi (Fernet)

Hanya MENAMBAH satu tabel. Tidak ada kolom atau data lama yang diubah.
Rollback: alembic downgrade e4b9a2c6d8f1 (menghapus tabel ini saja, key kembali dibaca dari env).

Revision ID: a1f3c5e7b9d2
Revises: e4b9a2c6d8f1
Create Date: 2026-12-19 00:10:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = 'a1f3c5e7b9d2'
down_revision: Union[str, Sequence[str], None] = 'e4b9a2c6d8f1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'app_secrets',
        sa.Column('name', sa.String(length=64), nullable=False),
        sa.Column('ciphertext', sa.Text(), nullable=False, comment='Token Fernet, master key di luar DB'),
        sa.Column('last4', sa.String(length=4), nullable=False, comment='4 karakter terakhir untuk ditampilkan'),
        sa.Column('key_id', sa.String(length=16), nullable=False, comment='Sidik jari master key pengenkripsi'),
        sa.Column('updated_by', postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.ForeignKeyConstraint(['updated_by'], ['users.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('name'),
    )


def downgrade() -> None:
    op.drop_table('app_secrets')
