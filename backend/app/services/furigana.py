"""Furigana dari analisis morfologi (SudachiPy + kamus small), tanpa AI dan tanpa biaya.

Hasil berupa token {s: teks, r: bacaan hiragana | None}. Bacaan hanya diberikan untuk bagian yang
mengandung kanji, dan okurigana dipisahkan (覆さ -> 覆[くつがえ] + さ) supaya ruby tepat di atas kanji.
Bacaan hasil analisis bisa keliru untuk kata dengan banyak bacaan, sehingga disimpan dengan
origin=analyzer dan ditampilkan sebagai "Analisis morfologi", bukan sebagai kebenaran mutlak.
"""
import re
import threading
from functools import lru_cache

KANJI = r"々〆一-鿿㐀-䶿豈-﫿"
_HAS_KANJI = re.compile(f"[{KANJI}]")
_KANJI_RUN = re.compile(f"([{KANJI}]+)")
_lock = threading.Lock()


def kata_to_hira(s: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


@lru_cache(maxsize=1)
def _tokenizer():
    from sudachipy import Dictionary
    return Dictionary(dict="small").tokenizer()


def _align(surface: str, reading: str) -> list[dict]:
    """Pecah satu morfem menjadi bagian kanji (dengan bacaan) dan kana (tanpa bacaan)."""
    if not _HAS_KANJI.search(surface):
        return [{"s": surface, "r": None}]
    parts = [p for p in _KANJI_RUN.split(surface) if p]
    pattern = "".join("(.+?)" if _HAS_KANJI.search(p) else f"({re.escape(kata_to_hira(p))})" for p in parts)
    m = re.fullmatch(pattern, reading)
    if not m:
        return [{"s": surface, "r": reading}]
    return [{"s": p, "r": g if _HAS_KANJI.search(p) else None} for p, g in zip(parts, m.groups(), strict=True)]


def tokens(text: str | None) -> list[dict]:
    if not text:
        return []
    from sudachipy import SplitMode
    out: list[dict] = []
    # Tokenizer Sudachi tidak thread-safe
    with _lock:
        morphemes = [(m.surface(), m.reading_form()) for m in _tokenizer().tokenize(text, SplitMode.C)]
    for surface, reading in morphemes:
        r = kata_to_hira(reading)
        if not _HAS_KANJI.search(surface) or not r or r == "キゴウ":
            out.append({"s": surface, "r": None})
        else:
            out.extend(_align(surface, r))
    # gabungkan token tanpa bacaan yang berurutan supaya payload ringkas
    merged: list[dict] = []
    for t in out:
        if merged and t["r"] is None and merged[-1]["r"] is None:
            merged[-1] = {"s": merged[-1]["s"] + t["s"], "r": None}
        else:
            merged.append(t)
    return merged


def reading_text(toks: list[dict]) -> str:
    return "".join(t["r"] or t["s"] for t in toks)


def for_question(prompt: str | None, stem: str, passage: str | None, options: list[str]) -> dict:
    stem_t = tokens(stem)
    return {
        "tokens": stem_t,  # kompatibel dengan tampilan Phase 2 (furigana teks soal)
        "prompt": tokens(prompt),
        "passage": tokens(passage),
        "options": [tokens(o) for o in options],
        "text": reading_text(stem_t),
        "analyzer": "sudachipy/small",
    }


def morphemes(text: str) -> list[dict]:
    """Analisis morfologi untuk identifikasi seleksi teks: bentuk asli, bentuk kamus, bacaan (hiragana), kelas kata."""
    from sudachipy import SplitMode
    with _lock:
        ms = [(m.surface(), m.dictionary_form(), m.reading_form(), m.part_of_speech()[:2])
              for m in _tokenizer().tokenize(text, SplitMode.C)]
    return [{"surface": s, "lemma": d, "reading": kata_to_hira(r), "pos": p[0], "pos2": p[1]} for s, d, r, p in ms]


def reading_of(text: str) -> str:
    """Bacaan hiragana seluruh teks dari analisis morfologi (bisa keliru untuk kata dengan banyak bacaan)."""
    return "".join(m["reading"] if _HAS_KANJI.search(m["surface"]) else m["surface"] for m in morphemes(text))
