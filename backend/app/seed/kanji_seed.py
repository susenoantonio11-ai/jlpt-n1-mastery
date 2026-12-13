"""Isi master Kanji Library (tabel kanji + kanji_*) dari app/data/kanji_library.json.

Idempoten dan aman untuk production:
- Dilewati bila sidik jari file sama dengan yang terakhir diisi (kanji_sources code=manabi_dataset).
- Arti Indonesia (kanji.meaning_id, kanji_meanings lang=id) dan terjemahan Indonesia contoh TIDAK ditimpa.
  Terjemahan contoh hanya dikosongkan bila kalimat/katanya berubah.
- Hanya baris bersumber (origin=source) yang diganti. Validasi duplikat dan level dilakukan sebelum menulis.
"""
import hashlib
import json
from collections import Counter
from datetime import date
from pathlib import Path

from sqlalchemy import case, delete, func, select, text, update
from sqlalchemy.dialects.postgresql import insert

from app.models import Kanji, KanjiExample, KanjiLevelSource, KanjiMeaning, KanjiReading, KanjiSource, KanjiStrokeOrder
from app.models.enums import ContentOrigin

PATH = Path(__file__).resolve().parent.parent / "data" / "kanji_library.json"
CHUNK = 1000
RETRIEVED = date(2026, 12, 13)

SOURCES = [
    {"code": "kanjidic2", "name": "KANJIDIC2 (EDRDG)", "url": "https://www.edrdg.org/wiki/index.php/KANJIDIC_Project",
     "license": "CC BY-SA 4.0", "attribution": "KANJIDIC2, Electronic Dictionary Research and Development Group (EDRDG), "
     "https://www.edrdg.org/edrdg/licence.html", "role": "Karakter, arti Inggris, on/kun, goresan, radikal, kelas, frekuensi, level JLPT lama"},
    {"code": "jmdict", "name": "JMdict (EDRDG)", "url": "https://www.edrdg.org/jmdict/j_jmdict.html", "license": "CC BY-SA 4.0",
     "attribution": "JMdict, Electronic Dictionary Research and Development Group (EDRDG)", "role": "Contoh kata, bacaan (furigana), arti Inggris"},
    {"code": "kanjivg", "name": "KanjiVG", "url": "https://kanjivg.tagaini.net", "license": "CC BY-SA 3.0",
     "attribution": "KanjiVG, Copyright (C) Ulrich Apel", "role": "Urutan goresan (SVG)"},
    {"code": "waller", "name": "Jonathan Waller, JLPT Resources", "url": "http://www.tanos.co.uk/jlpt/", "license": "CC BY",
     "attribution": "Daftar kanji JLPT Jonathan Waller (tanos.co.uk), lewat github.com/davidluzgouveia/kanji-data commit 7ada8dd. "
     "Perkiraan komunitas, bukan daftar resmi JLPT", "role": "Level JLPT N5-N1 (perkiraan)"},
    {"code": "jisho_check", "name": "Jisho.org (validasi silang)", "url": "https://jisho.org", "license": "Tidak disalin, hanya pembanding",
     "attribution": "Jisho.org, tag #jlpt-n1..n5, diakses 13 Des 2026 (docs/evidence/jisho_waller_2026-12-13.json)",
     "role": "Cek silang daftar Waller, tidak dipakai sebagai data"},
    {"code": "kanjidic2_old_jlpt", "name": "KANJIDIC2 level JLPT lama", "url": "https://www.edrdg.org/wiki/index.php/KANJIDIC_Project",
     "license": "CC BY-SA 4.0", "attribution": "Field jlpt KANJIDIC2 (tes sebelum 2010, Level 4-1)", "role": "Pembanding level"},
    {"code": "tatoeba", "name": "Tatoeba / Tanaka Corpus", "url": "https://tatoeba.org", "license": "CC BY 2.0 FR",
     "attribution": "Kalimat dari Tatoeba (tatoeba.org), ditautkan lewat JMdict", "role": "Contoh kalimat + terjemahan Inggris"},
    {"code": "kanji_alive", "name": "Kanji alive", "url": "https://github.com/kanjialive/kanji-data-media", "license": "CC BY 4.0",
     "attribution": "Kanji alive (kanjialive.com)", "role": "Pembanding jumlah goresan, ketersediaan video tulisan tangan"},
]


def load() -> dict:
    with PATH.open(encoding="utf-8") as f:
        return json.load(f)


def validate(data: dict) -> None:
    """Tolak data yang melanggar aturan sebelum menyentuh database."""
    es = data["entries"]
    dup = [c for c, n in Counter(e["c"] for e in es).items() if n > 1]
    if dup:
        raise ValueError(f"Kanji duplikat: {dup[:20]}")
    for e in es:
        if len(e["c"]) != 1:
            raise ValueError(f"Bukan satu karakter: {e['c']}")
        if (e["level"] is None) != (e["level_source"] is None):
            raise ValueError(f"Level tanpa sumber: {e['c']}")
        if e["level"] is not None and e["level"] not in (1, 2, 3, 4, 5):
            raise ValueError(f"Level di luar N5-N1: {e['c']}")
        if e["validation_status"] not in ("verified", "needs_review", "incomplete"):
            raise ValueError(f"Status validasi tidak dikenal: {e['c']}")


def _chunks(rows):
    for i in range(0, len(rows), CHUNK):
        yield rows[i:i + CHUNK]


def seed_kanji(db, data: dict | None = None) -> dict:
    raw = PATH.read_bytes() if data is None else json.dumps(data, sort_keys=True).encode()
    fp = hashlib.sha256(raw).hexdigest()[:16]
    data = data if data is not None else json.loads(raw)
    validate(data)
    # Baris lama (sebelum Kanji Library) menyimpan arti kosong '' yang sempat ditandai origin 'user' oleh migrasi
    # 8011c021e095. Arti kosong = belum ada, supaya tombol terjemahan AI bisa mengisinya. Idempoten, jalan tiap seed.
    db.execute(update(Kanji).where(func.btrim(Kanji.meaning_id) == "").values(meaning_id=None, meaning_id_origin=None))
    meta = data["meta"]["sources"]
    have = db.scalar(select(KanjiSource.version).where(KanjiSource.code == "manabi_dataset"))
    if have == fp:
        return {"kanji": len(data["entries"]), "skipped": True}

    # 1. Sumber
    versions = {"kanjidic2": meta["kanjidic2"]["version"], "jmdict": meta["jmdict"]["date"], "kanjivg": meta["kanjivg"]["version"],
                "waller": "kanji-data 7ada8dd", "kanjidic2_old_jlpt": meta["kanjidic2"]["version"], "tatoeba": "via JMdict " + meta["jmdict"]["date"],
                "jisho_check": "2026-12-13", "kanji_alive": "master " + meta["kanji_alive"]["sha256"][:8]}
    rows = [s | {"version": versions[s["code"]], "retrieved_on": RETRIEVED} for s in SOURCES]
    stmt = insert(KanjiSource).values(rows)
    db.execute(stmt.on_conflict_do_update(index_elements=["code"], set_={c: stmt.excluded[c] for c in
                                         ("name", "url", "license", "version", "retrieved_on", "attribution", "role")}))
    src = dict(db.execute(select(KanjiSource.code, KanjiSource.id)).all())

    # 2. Master kanji (urutan per level: frekuensi, lalu goresan)
    es = data["entries"]
    order = sorted(es, key=lambda e: (e["level"] or 9, e["freq"] or 9999, e["strokes"], e["c"]))
    pos, counter = {}, Counter()
    for e in order:
        counter[e["level"]] += 1
        pos[e["c"]] = counter[e["level"]]
    krows = [{
        "character": e["c"], "onyomi": [r[:16] for r in e["on"]], "kunyomi": [r[:16] for r in e["kun"]], "meanings_en": e["en"],
        "stroke_count": e["strokes"], "jlpt_level": e["level"], "level_source": e["level_source"], "old_jlpt_level": e["old_jlpt"],
        "position": pos[e["c"]], "category": e["category"], "grade": e["grade"], "frequency": e["freq"],
        "radical_number": e["radical"]["n"], "radical": e["radical"]["c"], "radical_name": e["radical"]["name"],
        "validation_status": e["validation_status"], "issues": e["issues"], "notes": e["notes"], "origin": ContentOrigin.SOURCE.value,
    } for e in es]
    ids = {}
    for part in _chunks(krows):
        stmt = insert(Kanji).values(part)
        stmt = stmt.on_conflict_do_update(index_elements=["character"], set_={c: stmt.excluded[c] for c in part[0] if c != "character"}
                                          | {"updated_at": text("now()")}).returning(Kanji.id, Kanji.character)
        ids.update({ch: kid for kid, ch in db.execute(stmt)})
    # Kanji bersumber yang tidak ada lagi di dataset: level dicabut (tidak dihapus, karena bisa dirujuk soal/kartu)
    db.execute(update(Kanji).where(Kanji.origin == ContentOrigin.SOURCE, Kanji.character.not_in(list(ids)))
               .values(jlpt_level=None, level_source=None, position=None))
    kids = list(ids.values())

    # 3. Bacaan, arti Inggris, level per sumber, urutan goresan: diganti penuh (semuanya bersumber)
    for model in (KanjiReading, KanjiLevelSource, KanjiStrokeOrder):
        db.execute(delete(model).where(model.kanji_id.in_(kids)))
    db.execute(delete(KanjiMeaning).where(KanjiMeaning.kanji_id.in_(kids), KanjiMeaning.origin == ContentOrigin.SOURCE))
    reads, means, levels, strokes = [], [], [], []
    for e in es:
        k = ids[e["c"]]
        for i, (r, ro) in enumerate(zip(e["on"], e["on_romaji"]), 1):
            plain = "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in r)
            reads.append({"kanji_id": k, "kind": "on", "reading": r[:24], "plain": plain[:24], "romaji": ro[:48], "position": i, "source_id": src["kanjidic2"]})
        for i, (r, ro) in enumerate(zip(e["kun"], e["kun_romaji"]), 1):
            reads.append({"kanji_id": k, "kind": "kun", "reading": r[:24], "plain": r.replace(".", "").replace("-", "")[:24],
                          "romaji": ro[:48], "position": i, "source_id": src["kanjidic2"]})
        for i, m in enumerate(e["en"], 1):
            means.append({"kanji_id": k, "lang": "en", "meaning": m, "position": i, "origin": ContentOrigin.SOURCE.value, "source_id": src["kanjidic2"]})
        if e["level"]:
            levels.append({"kanji_id": k, "source_id": src["waller"], "scheme": "new", "level": e["level"], "note": None})
        if e["jisho_level"]:
            levels.append({"kanji_id": k, "source_id": src["jisho_check"], "scheme": "new", "level": e["jisho_level"], "note": None})
        if e["old_jlpt"]:
            note = next((n for n in e["notes"] if n.startswith("Level lama")), None)
            levels.append({"kanji_id": k, "source_id": src["kanjidic2_old_jlpt"], "scheme": "old", "level": e["old_jlpt"], "note": note})
        if e["strokes_kvg"]:
            strokes.append({"kanji_id": k, "stroke_count": e["strokes_kvg"], "matches_reference": e["strokes_kvg"] == e["strokes"],
                            "asset_path": f"/kanjivg/{ord(e['c']):05x}.json", "source_id": src["kanjivg"], "has_video": e["kanjialive"]})
    assert len(reads) == len({(r["kanji_id"], r["kind"], r["reading"]) for r in reads}), "bacaan duplikat"
    for model, rows_ in ((KanjiReading, reads), (KanjiMeaning, means), (KanjiLevelSource, levels), (KanjiStrokeOrder, strokes)):
        for part in _chunks(rows_):
            db.execute(insert(model).values(part))

    # 4. Contoh: upsert per posisi, terjemahan Indonesia dipertahankan bila teksnya sama
    ex = []
    for e in es:
        k = ids[e["c"]]
        for i, w in enumerate(e["words"], 1):
            ex.append({"kanji_id": k, "kind": "word", "position": i, "text_ja": w["w"], "reading": w["r"], "romaji": w["romaji"],
                       "meaning_en": w["en"], "vocab_jlpt_level": w["vl"], "jmdict_seq": w["seq"], "source_id": src["jmdict"],
                       "source_ref": str(w["seq"])})
        for i, s in enumerate(e["sentences"], 1):
            ex.append({"kanji_id": k, "kind": "sentence", "position": i, "text_ja": s["ja"], "reading": None, "romaji": None,
                       "meaning_en": s["en"], "vocab_jlpt_level": None, "jmdict_seq": s["seq"], "source_id": src["tatoeba"],
                       "source_ref": s["ref"]})
    keep = {(r["kanji_id"], r["kind"], r["position"]) for r in ex}
    for part in _chunks(ex):
        stmt = insert(KanjiExample).values(part)
        same = KanjiExample.text_ja == stmt.excluded.text_ja
        db.execute(stmt.on_conflict_do_update(constraint="uq_kanji_examples_kanji_kind_pos", set_={
            **{c: stmt.excluded[c] for c in ("text_ja", "reading", "romaji", "meaning_en", "vocab_jlpt_level", "jmdict_seq", "source_id", "source_ref")},
            "meaning_id": case((same, KanjiExample.meaning_id), else_=None),
            "meaning_id_origin": case((same, KanjiExample.meaning_id_origin), else_=None),
        }))
    stale = [r.id for r in db.execute(select(KanjiExample.id, KanjiExample.kanji_id, KanjiExample.kind, KanjiExample.position)
                                      .where(KanjiExample.kanji_id.in_(kids))) if (r.kanji_id, r.kind, r.position) not in keep]
    if stale:
        db.execute(delete(KanjiExample).where(KanjiExample.id.in_(stale)))

    # 5. Sidik jari dataset
    stmt = insert(KanjiSource).values(code="manabi_dataset", name="Dataset Kanji Library MANABI", url="data/kanji-library/",
                                      license="CC BY-SA 4.0", version=fp, retrieved_on=RETRIEVED,
                                      attribution="Turunan sumber di atas, dibangun oleh backend/scripts/data_build/build_kanji_library.py",
                                      role="Sidik jari file app/data/kanji_library.json yang terakhir diisi")
    db.execute(stmt.on_conflict_do_update(index_elements=["code"], set_={"version": fp}))
    db.flush()
    return {"kanji": len(ids), "readings": len(reads), "meanings_en": len(means), "level_sources": len(levels),
            "stroke_orders": len(strokes), "examples": len(ex), "skipped": False}
