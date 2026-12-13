"""Dataset dan seed Kanji Library per level JLPT."""
import json
from collections import Counter

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError

from app.models import Kanji, KanjiExample, KanjiLevelSource, KanjiMeaning, KanjiSource, KanjiStrokeOrder
from app.models.enums import ContentOrigin
from app.seed import kanji_seed

EXPECTED = {5: 79, 4: 166, 3: 367, 2: 367, 1: 1232}


@pytest.fixture(scope="module")
def data():
    return kanji_seed.load()


def test_dataset_counts_match_waller_and_jisho(data):
    es = data["entries"]
    assert Counter(e["level"] for e in es if e["level"]) == EXPECTED
    assert len({e["c"] for e in es}) == len(es)  # tidak ada duplikat
    # Setiap level punya sumber, dan cek silang Jisho sama persis
    for e in es:
        assert (e["level"] is None) == (e["level_source"] is None)
        assert e["jisho_level"] == e["level"]
        assert e["id"] is None  # arti Indonesia tidak pernah dikarang di dataset


def test_known_facts(data):
    by = {e["c"]: e for e in data["entries"]}
    assert by["祭"]["strokes"] == 11 and by["祭"]["level"] == 2
    assert by["分"]["level"] is None and by["分"]["old_jlpt"] == 4  # celah daftar Waller tetap tanpa level
    assert by["翔"]["category"] == "jinmeiyou" and by["翔"]["level"] == 1
    assert by["一"]["on"] == ["イチ", "イツ"]


def test_validate_rejects_bad_data(data):
    bad = {"meta": data["meta"], "entries": [dict(data["entries"][0]), dict(data["entries"][0])]}
    with pytest.raises(ValueError, match="duplikat"):
        kanji_seed.validate(bad)
    e = dict(data["entries"][0], level_source=None)
    with pytest.raises(ValueError, match="tanpa sumber"):
        kanji_seed.validate({"meta": data["meta"], "entries": [e]})


def test_seed_is_idempotent_and_keeps_indonesian(db, data):
    r = kanji_seed.seed_kanji(db)
    db.commit()
    assert r["kanji"] == 2387 and not r["skipped"]
    levels = dict(db.execute(select(Kanji.jlpt_level, func.count()).group_by(Kanji.jlpt_level)).all())
    assert {k: v for k, v in levels.items() if k} == EXPECTED and levels[None] == 176
    assert db.scalar(select(func.count()).select_from(KanjiStrokeOrder)) == 2387
    assert db.scalar(select(func.count()).select_from(KanjiSource)) == len(kanji_seed.SOURCES) + 1

    k = db.scalar(select(Kanji).where(Kanji.character == "祭"))
    k.meaning_id, k.meaning_id_origin = "perayaan", ContentOrigin.AI_GENERATED
    db.add(KanjiMeaning(kanji_id=k.id, lang="id", meaning="perayaan", position=1, origin=ContentOrigin.AI_GENERATED))
    db.execute(update(KanjiExample).where(KanjiExample.kanji_id == k.id, KanjiExample.kind == "word", KanjiExample.position == 1)
               .values(meaning_id="festival", meaning_id_origin=ContentOrigin.AI_GENERATED))
    db.commit()

    assert kanji_seed.seed_kanji(db)["skipped"]
    db.execute(update(KanjiSource).where(KanjiSource.code == "manabi_dataset").values(version="lama"))
    db.commit()
    assert not kanji_seed.seed_kanji(db)["skipped"]
    db.commit()
    db.expire_all()
    k = db.scalar(select(Kanji).where(Kanji.character == "祭"))
    assert k.meaning_id == "perayaan" and k.stroke_count == 11
    assert db.scalar(select(KanjiMeaning.meaning).where(KanjiMeaning.kanji_id == k.id, KanjiMeaning.lang == "id")) == "perayaan"
    assert db.scalar(select(KanjiExample.meaning_id).where(KanjiExample.kanji_id == k.id, KanjiExample.kind == "word",
                                                           KanjiExample.position == 1)) == "festival"
    assert db.scalar(select(func.count()).select_from(KanjiLevelSource).where(KanjiLevelSource.kanji_id == k.id)) == 3


def test_constraints(db):
    db.add(Kanji(character="試", jlpt_level=3, level_source=None))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()
    db.add(Kanji(character="試", stroke_count=0))
    with pytest.raises(IntegrityError):
        db.commit()
    db.rollback()


def test_exports_present():
    from pathlib import Path
    d = Path(__file__).resolve().parents[2] / "data" / "kanji-library"
    for f in ("kanji_library.json", "kanji_library.csv", "kanji_examples.csv", "level_comparison.csv", "validation_report.md"):
        assert (d / f).exists(), f
    assert json.loads((d / "kanji_library.json").read_text(encoding="utf-8"))["meta"]["counts"]["total"] == 2387


def test_seed_clears_empty_legacy_meaning(db):
    """Baris kanji lama menyimpan arti '' yang oleh migrasi ditandai 'user'. Seed harus mengosongkannya (NULL) meski
    dataset tidak berubah, supaya terjemahan AI bisa mengisinya."""
    kanji_seed.seed_kanji(db)
    db.execute(update(Kanji).where(Kanji.character == "日").values(meaning_id="", meaning_id_origin=ContentOrigin.USER))
    db.commit()
    assert kanji_seed.seed_kanji(db)["skipped"]
    db.commit()
    db.expire_all()
    k = db.scalar(select(Kanji).where(Kanji.character == "日"))
    assert k.meaning_id is None and k.meaning_id_origin is None
