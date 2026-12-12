"""Normalisasi pola grammar untuk deteksi duplikat.

Contoh: "～にほかならない", "〜にほかならない", "にほかならない" dan "~ に ほかならない" dianggap sama.
Tanda kurung dibuang tetapi isinya dipertahankan: "をものともせず（に）" -> "をものともせずに".
Salinan aturan ini ada di migrasi ceafb49cea1c (backfill), jangan ubah tanpa migrasi data."""
import re
import unicodedata


def normalize(p: str | None) -> str:
    s = unicodedata.normalize("NFKC", p or "").lower()
    s = re.sub(r"[～〜~・\s　]", "", s)
    s = re.sub(r"[()（）\[\]【】「」『』]", "", s)
    s = s.strip("。、.,:：;；-‐")
    return s[:64] or (p or "")[:64]


def display(p: str) -> str:
    """Bentuk tampilan: tilde gelombang standar ～ dan tanpa spasi berlebih."""
    s = (p or "").strip().replace("〜", "～").replace("~", "～")
    return re.sub(r"\s+", " ", s)[:64]
