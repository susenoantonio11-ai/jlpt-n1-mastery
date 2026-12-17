"""Pemetaan taxonomy internal MANABI ke struktur section resmi JLPT (versioned).

Lima kategori MANABI (漢字, 言葉, 文法, 読解, 聴解) adalah taxonomy INTERNAL, bukan lima section resmi JLPT.
Struktur resmi (sumber: jlpt.jp, "Test Sections and Test Times", berlaku sejak 2010, dicek Des 2026):

- N1, N2: (1) 言語知識（文字・語彙・文法）・読解  (2) 聴解
- N3, N4, N5: (1) 言語知識（文字・語彙）  (2) 言語知識（文法）・読解  (3) 聴解

漢字 termasuk 文字・語彙 (mis. 漢字読み, 表記), bukan section tersendiri.

Pemetaan ini hanya dipakai untuk menampilkan ringkasan per section (Media Library, Content Studio). Level tidak
pernah ditebak: tanpa jlpt_level, section tidak dihitung.
"""
from typing import Literal

MAPPING_VERSION = "jlpt-2010-v1"

CATEGORIES: tuple[str, ...] = ("kanji", "vocabulary", "grammar", "reading", "listening")

SectionCode = Literal["language_knowledge_reading", "language_knowledge_vocabulary",
                      "language_knowledge_grammar_reading", "listening"]

# (kode, label resmi Jepang, label Inggris, kategori internal)
_UPPER: tuple[tuple[str, str, str, tuple[str, ...]], ...] = (
    ("language_knowledge_reading", "言語知識（文字・語彙・文法）・読解",
     "Language Knowledge (Vocabulary/Grammar)・Reading", ("kanji", "vocabulary", "grammar", "reading")),
    ("listening", "聴解", "Listening", ("listening",)),
)
_LOWER: tuple[tuple[str, str, str, tuple[str, ...]], ...] = (
    ("language_knowledge_vocabulary", "言語知識（文字・語彙）", "Language Knowledge (Vocabulary)",
     ("kanji", "vocabulary")),
    ("language_knowledge_grammar_reading", "言語知識（文法）・読解", "Language Knowledge (Grammar)・Reading",
     ("grammar", "reading")),
    ("listening", "聴解", "Listening", ("listening",)),
)


def sections_for(level: int | None) -> tuple[tuple[str, str, str, tuple[str, ...]], ...]:
    if level in (1, 2):
        return _UPPER
    if level in (3, 4, 5):
        return _LOWER
    return ()


def official_section(level: int | None, category: str | None) -> tuple[str, int] | None:
    """(kode section resmi, urutan section mulai 1) untuk kategori internal pada level tertentu."""
    for order, (code, _ja, _en, cats) in enumerate(sections_for(level), start=1):
        if category in cats:
            return code, order
    return None


def section_counts(level: int | None, counts: dict[str, int]) -> list[dict]:
    """Ringkasan jumlah soal per section resmi dari jumlah per kategori internal (angka nyata, bukan perkiraan)."""
    out = []
    for order, (code, ja, en, cats) in enumerate(sections_for(level), start=1):
        out.append({"code": code, "order": order, "label_ja": ja, "label_en": en,
                    "count": sum(counts.get(c, 0) for c in cats)})
    return out
