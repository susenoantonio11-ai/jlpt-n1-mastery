"""Tabel pendukung Kanji Library per level JLPT. Master kanji ada di tabel `kanji` (app/models/content.py).

Prinsip:
- Semua data faktual punya sumber (kanji_sources) dan bisa dilacak ke versi dataset.
- Level per sumber disimpan terpisah (kanji_level_sources) supaya perbedaan antar sumber tercatat, tanpa mengubah level utama.
- Konten AI (arti/terjemahan Indonesia) dibedakan lewat kolom *_origin, tidak pernah ditandai sebagai sumber.
- Progress dan bookmark user memakai study_cards + card_reviews yang sudah ada (study_cards.kanji_id), supaya progress
  Kanji Library dan Kosakata & Kanji tidak terpecah.
"""
import uuid
from datetime import date

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.enums import ContentOrigin, str_enum


class KanjiSource(Base):
    """Sumber data berlisensi (KANJIDIC2, JMdict, KanjiVG, daftar Waller, Kanji alive, Tatoeba, cek Jisho)."""
    __tablename__ = "kanji_sources"

    id: Mapped[int] = mapped_column(sa.SmallInteger, sa.Identity(), primary_key=True)
    code: Mapped[str] = mapped_column(sa.String(32), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(sa.String(120), nullable=False)
    url: Mapped[str] = mapped_column(sa.Text, nullable=False)
    license: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    version: Mapped[str | None] = mapped_column(sa.String(64))
    retrieved_on: Mapped[date | None] = mapped_column(sa.Date)
    attribution: Mapped[str] = mapped_column(sa.Text, nullable=False)
    role: Mapped[str] = mapped_column(sa.Text, nullable=False, comment="Dipakai untuk apa")


class KanjiReading(Base):
    __tablename__ = "kanji_readings"

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    kanji_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("kanji.id", ondelete="CASCADE"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(sa.String(3), nullable=False)
    reading: Mapped[str] = mapped_column(sa.String(24), nullable=False, comment="Apa adanya dari KANJIDIC2 (on = katakana)")
    plain: Mapped[str] = mapped_column(sa.String(24), nullable=False, comment="Tanpa titik okurigana dan tanda -, hiragana")
    romaji: Mapped[str] = mapped_column(sa.String(48), nullable=False, comment="Diturunkan otomatis (Hepburn)")
    position: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False)
    source_id: Mapped[int] = mapped_column(sa.ForeignKey("kanji_sources.id"), nullable=False)

    __table_args__ = (
        sa.CheckConstraint("kind IN ('on', 'kun')", name="kind_valid"),
        sa.UniqueConstraint("kanji_id", "kind", "reading", name="uq_kanji_readings_kanji_kind_reading"),
        sa.Index("ix_kanji_readings_plain", "plain"),
        sa.Index("ix_kanji_readings_romaji", "romaji"),
    )


class KanjiMeaning(Base):
    """Arti per bahasa. en dari KANJIDIC2 (origin=source). id dari AI (ai_generated, perlu dicek) atau user."""
    __tablename__ = "kanji_meanings"

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    kanji_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("kanji.id", ondelete="CASCADE"), nullable=False, index=True)
    lang: Mapped[str] = mapped_column(sa.String(2), nullable=False)
    meaning: Mapped[str] = mapped_column(sa.Text, nullable=False)
    position: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False)
    origin: Mapped[ContentOrigin] = mapped_column(str_enum(ContentOrigin, "content_origin"), nullable=False)
    source_id: Mapped[int | None] = mapped_column(sa.ForeignKey("kanji_sources.id"))
    llm_model: Mapped[str | None] = mapped_column(sa.String(64))

    __table_args__ = (
        sa.CheckConstraint("lang IN ('en', 'id')", name="lang_valid"),
        sa.CheckConstraint("origin <> 'source' OR source_id IS NOT NULL", name="source_needs_ref"),
        sa.UniqueConstraint("kanji_id", "lang", "position", name="uq_kanji_meanings_kanji_lang_pos"),
    )


class KanjiExample(Base):
    """Contoh kata (JMdict) dan kalimat (Tatoeba lewat JMdict). Terjemahan Indonesia dari AI berlabel atau kosong."""
    __tablename__ = "kanji_examples"

    id: Mapped[int] = mapped_column(sa.BigInteger, sa.Identity(), primary_key=True)
    kanji_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("kanji.id", ondelete="CASCADE"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(sa.String(8), nullable=False)
    position: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False)
    text_ja: Mapped[str] = mapped_column(sa.Text, nullable=False)
    reading: Mapped[str | None] = mapped_column(sa.Text, comment="Furigana (kana) untuk kata")
    romaji: Mapped[str | None] = mapped_column(sa.Text)
    meaning_en: Mapped[str | None] = mapped_column(sa.Text)
    meaning_id: Mapped[str | None] = mapped_column(sa.Text)
    meaning_id_origin: Mapped[ContentOrigin | None] = mapped_column(str_enum(ContentOrigin, "meaning_id_origin"))
    vocab_jlpt_level: Mapped[int | None] = mapped_column(sa.SmallInteger, comment="Level kosakata Waller kata ini, bila ada")
    jmdict_seq: Mapped[int | None] = mapped_column(sa.Integer)
    source_id: Mapped[int] = mapped_column(sa.ForeignKey("kanji_sources.id"), nullable=False)
    source_ref: Mapped[str | None] = mapped_column(sa.String(32), comment="Nomor entri JMdict atau nomor kalimat Tatoeba")

    __table_args__ = (
        sa.CheckConstraint("kind IN ('word', 'sentence')", name="kind_valid"),
        sa.CheckConstraint("vocab_jlpt_level IS NULL OR vocab_jlpt_level BETWEEN 1 AND 5", name="vocab_level_range"),
        sa.UniqueConstraint("kanji_id", "kind", "position", name="uq_kanji_examples_kanji_kind_pos"),
    )


class KanjiStrokeOrder(Base):
    """Urutan goresan. Path SVG disimpan sebagai file statis frontend/public/kanjivg/<hex>.json (tidak di database)."""
    __tablename__ = "kanji_stroke_orders"

    kanji_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("kanji.id", ondelete="CASCADE"), primary_key=True)
    stroke_count: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False, comment="Jumlah goresan di KanjiVG")
    matches_reference: Mapped[bool] = mapped_column(sa.Boolean, nullable=False, comment="Sama dengan KANJIDIC2")
    asset_path: Mapped[str] = mapped_column(sa.String(64), nullable=False)
    source_id: Mapped[int] = mapped_column(sa.ForeignKey("kanji_sources.id"), nullable=False)
    has_video: Mapped[bool] = mapped_column(sa.Boolean, default=False, server_default=sa.false(), nullable=False,
                                            comment="Ada video tulisan tangan Kanji alive (CC BY 4.0)")


class KanjiLevelSource(Base):
    """Level kanji menurut tiap sumber (tabel perbandingan klasifikasi). scheme new = N5-N1 (5..1), old = tes lama 4..1."""
    __tablename__ = "kanji_level_sources"

    kanji_id: Mapped[uuid.UUID] = mapped_column(sa.ForeignKey("kanji.id", ondelete="CASCADE"), primary_key=True)
    source_id: Mapped[int] = mapped_column(sa.ForeignKey("kanji_sources.id"), primary_key=True)
    scheme: Mapped[str] = mapped_column(sa.String(3), nullable=False)
    level: Mapped[int] = mapped_column(sa.SmallInteger, nullable=False)
    note: Mapped[str | None] = mapped_column(sa.Text)

    __table_args__ = (
        sa.CheckConstraint("scheme IN ('new', 'old')", name="scheme_valid"),
        sa.CheckConstraint("(scheme = 'new' AND level BETWEEN 1 AND 5) OR (scheme = 'old' AND level BETWEEN 1 AND 4)",
                           name="level_range"),
    )
