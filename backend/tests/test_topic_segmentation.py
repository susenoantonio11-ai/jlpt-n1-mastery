"""Uji unit segmentasi topik dan fitur teks (tanpa model: embedding sintetis yang terkontrol)."""
import numpy as np

from app.services import transcript_text as tt
from app.services.topic_segmentation import SegmentationConfig, find_boundaries, segment_topics


def _segments(n: int, seconds: float = 20.0, texts=None):
    return [{"start_time": i * seconds, "end_time": (i + 1) * seconds - 0.5,
             "text": texts[i] if texts else f"kalimat {i}"} for i in range(n)]


def _clustered(sizes, dim=32, noise=0.35, seed=7):
    rng = np.random.default_rng(seed)
    centers = rng.normal(size=(len(sizes), dim))
    rows = []
    for c, n in zip(centers, sizes, strict=True):
        rows.extend(c + noise * rng.normal(size=(n, dim)))
    return np.array(rows)


def test_detects_semantic_changes_without_fixed_topic_count():
    emb = _clustered([12, 15, 10])
    bounds, _ = find_boundaries(_segments(37), emb)
    assert bounds == [12, 27]


def test_single_topic_has_no_boundaries():
    emb = _clustered([30])
    bounds, _ = find_boundaries(_segments(30), emb)
    assert bounds == []


def test_min_duration_merges_short_topic():
    # topik tengah hanya 3 segmen x 20 dtk = 60 dtk < 90 dtk -> harus digabung
    emb = _clustered([12, 3, 12], noise=0.2)
    bounds, _ = find_boundaries(_segments(27), emb)
    for a, b in zip([0, *bounds], [*bounds, 27], strict=True):
        assert (b - a) * 20 >= 90


def test_max_duration_splits_long_topic():
    emb = _clustered([80])  # 80 x 20 dtk = 1600 dtk > 1200 dtk
    cfg = SegmentationConfig(max_topic_seconds=1200)
    bounds, _ = find_boundaries(_segments(80), emb, cfg)
    assert len(bounds) >= 1
    for a, b in zip([0, *bounds], [*bounds, 80], strict=True):
        assert (b - a) * 20 <= 1200 + 20


def test_topics_partition_all_segments_in_order():
    seg = _segments(37)
    topics = segment_topics(seg, _clustered([12, 15, 10]))
    idx = [i for t in topics for i in t["segment_indices"]]
    assert idx == list(range(37))  # tidak ada segmen hilang atau ganda
    for t in topics:
        assert t["start_time"] <= t["end_time"]
        assert t["title"] and t["summary"]
    starts = [t["start_time"] for t in topics]
    assert starts == sorted(starts)


def test_summary_and_title_only_use_transcript_text():
    texts = (["Hari ini kita belajar partikel wa dan ga dalam kalimat bahasa Jepang."] * 4
             + ["Partikel wa menandai topik kalimat."] * 4
             + ["Sekarang kita bahas kosakata cuaca seperti ame dan yuki."] * 4
             + ["Kosakata cuaca sering muncul di soal choukai."] * 4)
    seg = _segments(16, 30, texts)
    emb = _clustered([8, 8], noise=0.1)
    topics = segment_topics(seg, emb, SegmentationConfig(min_topic_seconds=60, min_topic_segments=3))
    assert len(topics) == 2
    corpus = " ".join(texts).lower()
    for t in topics:
        # ringkasan ekstraktif: setiap kalimatnya ada di transkrip
        for sentence in t["summary"].split(". "):
            assert sentence.strip(". ").lower() in corpus
        for k in t["keywords"]:
            assert k.lower() in corpus
    assert "partikel" in " ".join(topics[0]["keywords"])
    assert "cuaca" in " ".join(topics[1]["keywords"])


def test_script_language_detection():
    assert tt.script_language("今日は文法を勉強します") == "ja"
    assert tt.script_language("Hari ini kita belajar tata bahasa") == "id"
    assert tt.script_language("Contoh: 食べる artinya makan") in ("id", "ja")
    assert tt.script_language("123 ...") is None


def test_japanese_keywords_via_sudachi():
    docs = ["今日は日本語の文法を勉強します。文法の問題をたくさん解きます。",
            "次は天気の語彙です。天気予報で雨や雪の言葉を覚えます。"]
    kws = tt.ctfidf_keywords(docs)
    assert any("文法" in k for k in kws[0])
    assert any("天気" in k for k in kws[1])


def test_dominant_language():
    assert tt.dominant_language(["id", "id", "id", "ja"], [10, 10, 10, 1]) == "id"
    assert tt.dominant_language(["id", "ja"], [10, 10]) == "mixed"
    assert tt.dominant_language([None]) == "other"
