"""phase 3: kolom pipeline import dokumen

Revision ID: a1b2c3d4e5f6
Revises: cffeab92e5b1
Create Date: 2026-12-12
"""
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "a1b2c3d4e5f6"
down_revision = "cffeab92e5b1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("storage_backend", sa.String(16), nullable=False, server_default="local",
                                         comment="local | vercel_blob"))
    op.add_column("extraction_jobs", sa.Column("engine", sa.String(16), nullable=False, server_default="ai",
                                               comment="ai (LLM) | rule (deteksi pola tanpa AI)"))
    op.add_column("extraction_jobs", sa.Column("cursor", sa.Integer(), nullable=False, server_default="0",
                                               comment="Indeks unit (halaman/potongan) berikutnya yang diproses"))
    op.add_column("extraction_jobs", sa.Column("meta", postgresql.JSONB(), nullable=True,
                                               comment="Kunci jawaban terdeteksi, peringatan, statistik"))


def downgrade() -> None:
    op.drop_column("extraction_jobs", "meta")
    op.drop_column("extraction_jobs", "cursor")
    op.drop_column("extraction_jobs", "engine")
    op.drop_column("documents", "storage_backend")
