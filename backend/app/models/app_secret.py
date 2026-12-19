import uuid
from datetime import datetime

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class AppSecret(Base):
    """Rahasia aplikasi yang diisi admin (mis. API key AI). Hanya ciphertext yang disimpan, tidak pernah plaintext."""
    __tablename__ = "app_secrets"

    name: Mapped[str] = mapped_column(sa.String(64), primary_key=True)
    ciphertext: Mapped[str] = mapped_column(sa.Text, nullable=False, comment="Token Fernet, master key di luar DB")
    last4: Mapped[str] = mapped_column(sa.String(4), nullable=False, comment="4 karakter terakhir untuk ditampilkan")
    key_id: Mapped[str] = mapped_column(sa.String(16), nullable=False, comment="Sidik jari master key pengenkripsi")
    updated_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), sa.ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(sa.DateTime(timezone=True), server_default=sa.func.now(),
                                                 onupdate=sa.func.now(), nullable=False)
