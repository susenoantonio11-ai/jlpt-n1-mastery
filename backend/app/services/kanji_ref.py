"""Data referensi kanji dari sumber terbuka (KANJIDIC2 + JMdict, CC BY-SA 4.0). Lihat app/data/NOTICE.md."""
import json
from functools import lru_cache
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "data" / "kanji_ref.json"
ATTRIBUTION = ("Data kanji: KANJIDIC2 dan JMdict dari EDRDG (CC BY-SA 4.0). Level JLPT perkiraan dari daftar "
               "Jonathan Waller karena JLPT tidak merilis daftar kanji resmi sejak 2010.")


@lru_cache(maxsize=1)
def _all() -> dict[str, dict]:
    with PATH.open(encoding="utf-8") as f:
        return json.load(f)


def get(ch: str) -> dict | None:
    return _all().get(ch)


def strip_kun(r: str) -> str:
    """ひるがえ.る -> ひるがえる, -が.ち -> がち (bentuk untuk dibaca/dicari)."""
    return r.replace(".", "").replace("-", "")


def search(q: str, limit: int = 300) -> list[str]:
    """Cari kanji referensi berdasarkan bacaan (hiragana/katakana) atau arti Inggris."""
    q = q.strip().lower()
    if not q:
        return []
    kata = "".join(chr(ord(c) + 0x60) if "ぁ" <= c <= "ゖ" else c for c in q)
    hira = "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in q)
    out = []
    for ch, e in _all().items():
        reads = [strip_kun(r) for r in e.get("kun", [])] + e.get("on", [])
        if any(r.startswith(hira) or r.startswith(kata) for r in reads) or any(q in m.lower() for m in e.get("en", [])):
            out.append(ch)
    out.sort(key=lambda c: _all()[c].get("f") or 9999)
    return out[:limit]


def same_radical(ch: str, limit: int = 12) -> list[str]:
    e = get(ch)
    if not e or not e.get("r"):
        return []
    sib = [c for c, x in _all().items() if x.get("r") == e["r"] and c != ch and x.get("f")]
    sib.sort(key=lambda c: _all()[c]["f"])
    return sib[:limit]


@lru_cache(maxsize=5)
def chars_at_level(level: int) -> tuple[str, ...]:
    """Kanji referensi dengan perkiraan level JLPT `level` (1-5)."""
    return tuple(c for c, e in _all().items() if e.get("j") == level)
