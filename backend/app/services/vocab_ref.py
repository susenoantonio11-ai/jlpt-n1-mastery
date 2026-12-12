"""Kamus kosakata dari sumber terbuka untuk fitur koleksi (lihat app/data/NOTICE.md).

Isi: entri JMdict (EDRDG, CC BY-SA 4.0) yang bertanda umum (priority) ditambah kata yang ada di daftar JLPT perkiraan
(open-anki-jlpt-decks, MIT, berbasis daftar Jonathan Waller). Hanya arti Inggris. Arti Indonesia selalu dari AI atau user.
"""
import json
from functools import lru_cache
from pathlib import Path

PATH = Path(__file__).resolve().parent.parent / "data" / "vocab_ref.json"
ATTRIBUTION = ("Kamus: JMdict dari EDRDG (CC BY-SA 4.0). Level JLPT kosakata adalah perkiraan dari daftar Jonathan Waller "
               "(lewat open-anki-jlpt-decks, MIT) karena JLPT tidak merilis daftar resmi sejak 2010.")

POS_LABEL = {
    "noun": "Nomina (名詞)", "suru-verb": "Nomina + する (サ変)", "verb": "Verba (動詞)", "i-adj": "Adjektiva-i (形容詞)",
    "na-adj": "Adjektiva-na (形容動詞)", "no-adj": "Nomina + の", "adverb": "Adverbia (副詞)", "expression": "Ungkapan (表現)",
    "conjunction": "Konjungsi (接続詞)", "interjection": "Interjeksi (感動詞)", "pre-noun": "Prenomina (連体詞)",
    "suffix": "Sufiks (接尾辞)", "prefix": "Prefiks (接頭辞)", "counter": "Kata bilangan (助数詞)", "pronoun": "Pronomina (代名詞)",
    "particle": "Partikel (助詞)", "auxiliary": "Kata bantu (助動詞)", "other": "Lainnya",
}


@lru_cache(maxsize=1)
def _data() -> dict:
    with PATH.open(encoding="utf-8") as f:
        return json.load(f)


def lookup(form: str, reading: str | None = None) -> list[dict]:
    """Entri yang punya bentuk tulis atau bacaan `form`. Bila `reading` diberikan, entri dengan bacaan itu didahulukan
    dan entri dengan bacaan lain tetap dikembalikan (kata yang tulisannya sama tapi bacaannya beda adalah kata lain)."""
    d = _data()
    out = [d["entries"][i] for i in d["index"].get(form.strip(), [])]
    if reading:
        out.sort(key=lambda e: 0 if reading in e["r"] else 1)
    return out


def best(form: str, reading: str | None = None) -> dict | None:
    hits = lookup(form, reading)
    if reading:
        same = [e for e in hits if reading in e["r"]]
        return same[0] if same else None
    return hits[0] if hits else None
