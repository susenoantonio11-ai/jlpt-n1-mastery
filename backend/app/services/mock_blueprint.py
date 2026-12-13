"""Struktur Mock Examination per level JLPT.

Angka resmi (diperiksa 2026-12-13, situs jlpt.jp sedang maintenance, jadi dicek lewat ringkasan Wikipedia
"Japanese-Language Proficiency Test" yang mengutip jlpt.jp, dan cocok dengan spesifikasi antonio):
- Waktu tes: N1 110 + 55, N2 105 + 50, N3 30 + 70 + 40, N4 25 + 55 + 35, N5 20 + 40 + 30 menit.
- Bagian skor: N1-N3 言語知識 / 読解 / 聴解 masing-masing 0-60, N4-N5 言語知識・読解 0-120 dan 聴解 0-60.
- Batas lulus total: N1 100, N2 90, N3 95, N4 90, N5 80 dari 180. Batas per bagian 19 (N4-N5: 38 untuk
  言語知識・読解 dan 19 untuk 聴解).

TARGET jumlah soal BUKAN angka resmi. Jumlah soal resmi berbeda tiap tes, jadi ini target simulasi MANABI
yang kemudian dibatasi oleh soal berkunci yang benar-benar tersedia.
"""
from app.models.enums import Category

K, V, G, R, L = Category.KANJI, Category.VOCABULARY, Category.GRAMMAR, Category.READING, Category.LISTENING
CATEGORY_ORDER = [K, V, G, R, L]
CATEGORY_LABEL = {K: "漢字", V: "語彙", G: "文法", R: "読解", L: "聴解"}

# (key, judul, kategori, menit resmi)
TIMED: dict[int, list[tuple[str, str, list[Category], int]]] = {
    1: [("lk_reading", "言語知識（文字・語彙・文法）・読解", [K, V, G, R], 110), ("listening", "聴解", [L], 55)],
    2: [("lk_reading", "言語知識（文字・語彙・文法）・読解", [K, V, G, R], 105), ("listening", "聴解", [L], 50)],
    3: [("vocab", "言語知識（文字・語彙）", [K, V], 30), ("grammar_reading", "言語知識（文法）・読解", [G, R], 70),
        ("listening", "聴解", [L], 40)],
    4: [("vocab", "言語知識（文字・語彙）", [K, V], 25), ("grammar_reading", "言語知識（文法）・読解", [G, R], 55),
        ("listening", "聴解", [L], 35)],
    5: [("vocab", "言語知識（文字・語彙）", [K, V], 20), ("grammar_reading", "言語知識（文法）・読解", [G, R], 40),
        ("listening", "聴解", [L], 30)],
}

_N1_3 = [("language", "言語知識（文字・語彙・文法）", [K, V, G], 60, 19), ("reading", "読解", [R], 60, 19),
         ("listening", "聴解", [L], 60, 19)]
_N4_5 = [("language_reading", "言語知識（文字・語彙・文法）・読解", [K, V, G, R], 120, 38),
         ("listening", "聴解", [L], 60, 19)]
# (key, judul, kategori, skor maks, minimal per bagian)
SCORING: dict[int, list[tuple[str, str, list[Category], int, int]]] = {1: _N1_3, 2: _N1_3, 3: _N1_3, 4: _N4_5, 5: _N4_5}
PASS_TOTAL = {1: 100, 2: 90, 3: 95, 4: 90, 5: 80}
TOTAL_MAX = 180

# Target simulasi MANABI per kategori (bukan jumlah resmi)
TARGET: dict[int, dict[Category, int]] = {
    1: {K: 6, V: 19, G: 20, R: 25, L: 30},
    2: {K: 10, V: 18, G: 22, R: 21, L: 30},
    3: {K: 14, V: 21, G: 23, R: 16, L: 28},
    4: {K: 12, V: 16, G: 21, R: 7, L: 24},
    5: {K: 12, V: 10, G: 16, R: 6, L: 24},
}
SCALES = {"full": 1.0, "half": 0.5, "mini": 0.25}

SOURCES = {"bank", "auto", "document"}
DISCLAIMER = ("Estimasi MANABI dari persentase jawaban benar, BUKAN skor resmi JLPT. Skor resmi adalah scaled score "
              "hasil equating statistik, jadi persentase benar tidak sama dengan skor resmi.")


def blueprint(level: int) -> dict:
    return {
        "level": level,
        "timed_sections": [{"key": k, "title": t, "categories": [c.value for c in cats], "official_minutes": m}
                           for k, t, cats, m in TIMED[level]],
        "scoring_sections": [{"key": k, "title": t, "categories": [c.value for c in cats], "max": mx, "min": mn}
                             for k, t, cats, mx, mn in SCORING[level]],
        "pass_total": PASS_TOTAL[level],
        "total_max": TOTAL_MAX,
        "target": {c.value: n for c, n in TARGET[level].items()},
        "official_total_minutes": sum(m for *_, m in TIMED[level]),
    }


def target_count(level: int, cat: Category, scale: float) -> int:
    return max(1, round(TARGET[level][cat] * scale))


def section_minutes(level: int, key: str, got: int) -> int:
    """Waktu resmi bagian, disesuaikan proporsional bila soal yang terkumpul lebih sedikit dari target penuh."""
    _, _, cats, minutes = next(t for t in TIMED[level] if t[0] == key)
    full = sum(TARGET[level][c] for c in cats)
    if got >= full:
        return minutes
    return max(3, round(minutes * got / full))
