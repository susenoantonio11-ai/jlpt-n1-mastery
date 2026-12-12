"""Isi database master kosakata JLPT (tabel vocabulary + vocab_sets + vocab_examples) dari app/data/jlpt_vocab.json.

Idempoten dan aman untuk production: arti Indonesia dan terjemahan contoh yang sudah diisi (AI) tidak disentuh.
Insert memakai VALUES banyak baris per pernyataan supaya cepat walau database jauh (Neon dari build Vercel).
"""
import json
import math
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from app.models import VocabExample, VocabSet, Vocabulary
from app.models.enums import ContentOrigin
from app.services.romaji import to_romaji

PATH = Path(__file__).resolve().parent.parent / "data" / "jlpt_vocab.json"
SET_SIZE = 100
CHUNK = 500


def load() -> list[dict]:
    with PATH.open(encoding="utf-8") as f:
        return json.load(f)["entries"]


def seed_vocab(db, entries: list[dict] | None = None) -> dict:
    entries = entries if entries is not None else load()
    have = db.scalar(select(func.count()).select_from(Vocabulary).where(Vocabulary.origin == ContentOrigin.SOURCE,
                                                                         Vocabulary.set_id.is_not(None))) or 0
    have_ex = db.scalar(select(func.count()).select_from(VocabExample).where(VocabExample.source == "tatoeba")) or 0
    want_ex = sum(1 for e in entries if "x" in e)
    if have == len(entries) and have_ex >= want_ex:
        return {"vocabulary": have, "examples": have_ex, "skipped": True}

    by_level: dict[int, list[dict]] = {}
    for e in entries:  # file sudah terurut (frekuensi, bacaan) per level
        by_level.setdefault(e["l"], []).append(e)

    sets = {(s.level, s.number): s.id for s in db.scalars(select(VocabSet).where(VocabSet.owner_id.is_(None)))}
    for level, items in by_level.items():
        for n in range(1, math.ceil(len(items) / SET_SIZE) + 1):
            if (level, n) not in sets:
                vs = VocabSet(owner_id=None, level=level, number=n)
                db.add(vs)
                db.flush()
                sets[(level, n)] = vs.id

    rows = []
    for level, items in by_level.items():
        for i, e in enumerate(items):
            rows.append({
                "lemma": e["t"][:64], "reading": e["r"][:128], "romaji": to_romaji(e["r"])[:160],
                "meanings_en": e["g"], "pos": e["p"], "part_of_speech": e["p"][0] if e["p"] else None,
                "jlpt_level": level, "level_source": "waller_list", "freq_rank": e.get("f"), "jmdict_seq": e.get("s"),
                "set_id": sets[(level, i // SET_SIZE + 1)], "position": i % SET_SIZE + 1, "origin": ContentOrigin.SOURCE.value,
            })
    ids: dict[tuple[str, str], object] = {}
    for start in range(0, len(rows), CHUNK):
        stmt = insert(Vocabulary).values(rows[start:start + CHUNK])
        stmt = stmt.on_conflict_do_update(
            constraint="uq_vocabulary_lemma_reading",
            set_={c: stmt.excluded[c] for c in ("romaji", "meanings_en", "pos", "part_of_speech", "jlpt_level",
                                                "level_source", "freq_rank", "jmdict_seq", "set_id", "position", "origin")},
        ).returning(Vocabulary.id, Vocabulary.lemma, Vocabulary.reading)
        for vid, lemma, reading in db.execute(stmt):
            ids[(lemma, reading)] = vid

    ex_rows = []
    for e in entries:
        x = e.get("x")
        if x:
            ex_rows.append({"vocabulary_id": ids[(e["t"][:64], e["r"][:128])], "position": 1, "sentence_ja": x["ja"],
                            "sentence_reading": x.get("r"), "translation_en": x["en"], "source": "tatoeba",
                            "source_ref": x["id"][:64]})
    for start in range(0, len(ex_rows), CHUNK):
        stmt = insert(VocabExample).values(ex_rows[start:start + CHUNK])
        db.execute(stmt.on_conflict_do_nothing(constraint="uq_vocab_examples_vocab_pos"))
    db.flush()
    return {"vocabulary": len(rows), "examples": len(ex_rows), "skipped": False}
