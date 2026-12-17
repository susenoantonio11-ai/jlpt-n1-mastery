"""Uji unit deteksi struktur Choukai (tanpa database, tanpa model): transkrip sintetis yang meniru keluaran ASR."""
import itertools
import json

import pytest

from app.services.choukai_structure import detect_structure as _detect
from app.services.choukai_structure import (
    ChoukaiTemplate,
    DetectionConfig,
    find_markers,
    normalize_text,
    parse_number,
)

def detect_structure(segments, template, cfg=None, **kw):
    """Uji akurasi deteksi memakai batas persis di penanda (tanpa lead-in); lead-in diuji terpisah."""
    return _detect(segments, template, cfg or DetectionConfig(lead_in_seconds=0), **kw)


TEMPLATE = ChoukaiTemplate.from_dict({
    "template_code": "jlpt-n1-listening-2015",
    "sections": [{"mondai": 1, "question_count": 6}, {"mondai": 2, "question_count": 7},
                 {"mondai": 3, "question_count": 6}, {"mondai": 4, "question_count": 14},
                 {"mondai": 5, "question_count": 3}],
})
KANJI = {1: "一", 2: "二", 3: "三", 4: "四", 5: "五", 6: "六", 7: "七", 8: "八", 9: "九", 10: "十",
         11: "十一", 12: "十二", 13: "十三", 14: "十四"}


class Timeline:
    def __init__(self):
        self.t = 0.0
        self.segments = []

    def say(self, text, dur=4.0, gap=0.5, confidence=0.9):
        self.segments.append({"start_time": round(self.t, 2), "end_time": round(self.t + dur, 2),
                              "text": text, "confidence": confidence})
        self.t += dur + gap

    def silence(self, seconds):
        self.t += seconds


def build_exam(template=TEMPLATE, *, number_style="arabic", skip=(), example=True, conversation=None,
               example_text="男の人と女の人が話しています。"):
    """Transkrip ujian lengkap: 問題N, instruksi, 例, lalu N番 + percakapan + pertanyaan + jeda menjawab."""
    tl = Timeline()
    truth = {}
    tl.say("ただいまから聴解試験を始めます。", 5)
    for sec in template.sections:
        tl.say(f"問題{KANJI[sec.mondai] if number_style == 'kanji' else sec.mondai}", 2)
        tl.say("問題用紙を開けてください。まず質問を聞いてください。", 6)
        if example:
            tl.say("例", 1.5)
            tl.say(example_text, 20)
            tl.silence(10)
        for n in range(1, sec.question_count + 1):
            start = tl.t
            if (sec.mondai, n) not in skip:
                label = {"arabic": f"{n}番", "kanji": f"{KANJI[n]}番", "fullwidth": f"{chr(0xFF10 + n) if n < 10 else str(n)}番",
                         "kana": "いちばん" if n == 1 else f"{n}番"}[number_style]
                tl.say(label, 1.5)
            tl.say(conversation or "大学で男の学生と先生が話しています。", 25)
            tl.say("この中で一番大切なのは何ですか。", 4)    # 一番 = "paling", bukan penanda
            tl.silence(12)                                    # jeda menjawab
            truth[(sec.mondai, n)] = start
    tl.say("これで聴解試験を終わります。", 4)
    return tl.segments, truth


def _questions(result):
    return {(q.mondai, q.number): q for s in result.sections for q in s.questions}


# ------------------------------------------------------------------------------------------ normalisasi

@pytest.mark.parametrize("token,value", [
    ("1", 1), ("12", 12), ("一", 1), ("十", 10), ("十四", 14), ("二十", 20), ("じゅうよん", 14),
    ("いち", 1), ("なな", 7), ("しち", 7), ("きゅう", 9), ("じゅう", 10), ("十十", None), ("abc", None),
])
def test_parse_number(token, value):
    assert parse_number(token) == value


def test_normalize_fullwidth_and_katakana():
    assert normalize_text("問題１　イチバン") == "問題1 いちばん"


def test_marker_variants_are_recognized():
    segs = [{"start_time": i * 5, "end_time": i * 5 + 4, "text": t} for i, t in enumerate(
        ["問題１", "もんだいに", "Mondai 3", "１番", "じゅうよんばん", "二番。男の人が話しています。", "例"])]
    got = [(m.kind, m.number) for m in find_markers(segs)]
    assert got == [("mondai", 1), ("mondai", 2), ("mondai", 3), ("question", 1), ("question", 14),
                   ("question", 2), ("example", None)]


def test_non_marker_uses_of_ban_are_ignored_or_weak():
    segs = [{"start_time": 0, "end_time": 4, "text": t} for t in
            ["一番目の駅で降ります", "3番線から出ます", "問題ないです", "例えば図書館です"]]
    assert find_markers(segs) == []
    weak = find_markers([{"start_time": 0, "end_time": 4, "text": "この中で一番大切なのは何ですか"}])
    assert len(weak) == 1 and weak[0].position_score < 0.5


# ---------------------------------------------------------------------------------------- full exam

@pytest.mark.parametrize("style", ["arabic", "kanji", "fullwidth", "kana"])
def test_full_exam_detects_all_36_questions_with_reset_per_mondai(style):
    segs, truth = build_exam(number_style=style)
    res = detect_structure(segs, TEMPLATE)
    assert res.status == "ready", [a.message for a in res.anomalies]
    assert res.total_detected == 36 == res.total_expected
    assert [s.detected_questions for s in res.sections] == [6, 7, 6, 14, 3]
    qs = _questions(res)
    for key, start in truth.items():
        assert qs[key].audio_start == pytest.approx(start, abs=0.01)
    # 問題二 + 一番 = Mondai 2 soal 1, bukan soal 7
    assert (2, 1) in qs and qs[(2, 1)].audio_start > qs[(1, 6)].audio_start


def test_question_ranges_are_contiguous_and_include_answer_pause():
    segs, _ = build_exam()
    res = detect_structure(segs, TEMPLATE)
    sec1 = res.sections[0].questions
    for a, b in itertools.pairwise(sec1):
        assert a.audio_end == b.marker_start == a.next_marker_start
        assert a.speech_end < a.audio_end           # jeda menjawab ada di antara ucapan terakhir dan soal berikutnya
    # Soal terakhir Mondai 1 berakhir tepat di penanda 問題2
    assert sec1[-1].audio_end == res.sections[1].start_time
    # Contoh tidak dihitung sebagai soal 1
    assert res.sections[0].example_start < sec1[0].audio_start


def test_last_question_ends_at_media_end():
    segs, _ = build_exam()
    res = detect_structure(segs, TEMPLATE, audio_duration=3600.0)
    assert res.sections[-1].questions[-1].audio_end == 3600.0
    assert res.sections[-1].end_time == 3600.0


def test_missing_marker_does_not_shift_other_questions():
    segs, truth = build_exam(skip={(2, 3)})
    res = detect_structure(segs, TEMPLATE)
    qs = _questions(res)
    assert res.status == "needs_review"
    assert qs[(2, 3)].status == "missing" and qs[(2, 3)].audio_start is None
    assert qs[(2, 4)].audio_start == pytest.approx(truth[(2, 4)], abs=0.01)
    assert qs[(2, 2)].audio_end == qs[(2, 4)].marker_start
    assert qs[(2, 2)].needs_review                  # rentangnya ikut menampung soal yang hilang
    assert {"question_skipped", "question_missing"} <= {a.code for a in res.anomalies}


def test_duplicate_marker_does_not_create_duplicate_question():
    segs, _ = build_exam()
    idx = next(i for i, s in enumerate(segs) if s["text"] == "2番")
    dup = dict(segs[idx + 1], text="2番")
    segs.insert(idx + 2, dup)
    res = detect_structure(segs, TEMPLATE)
    assert res.sections[0].detected_questions == 6
    assert any(a.code == "duplicate_marker" for a in res.anomalies)


def test_missing_mondai_marker_is_inferred_from_number_restart():
    segs, truth = build_exam()
    segs = [s for s in segs if s["text"] != "問題3"]
    res = detect_structure(segs, TEMPLATE)
    qs = _questions(res)
    assert res.sections[2].detected_questions == 6
    assert qs[(3, 1)].audio_start == pytest.approx(truth[(3, 1)], abs=0.01)
    assert res.status == "needs_review"
    assert any(a.code == "mondai_inferred" and a.mondai == 3 for a in res.anomalies)


def test_ichiban_meaning_most_never_becomes_a_question():
    segs, _ = build_exam(conversation="一番好きな季節について話しています。")
    res = detect_structure(segs, TEMPLATE)
    assert res.total_detected == 36
    # "一番好き" di awal segmen boleh jadi kandidat lemah, tapi tidak boleh menggeser nomor
    assert all(q.marker_text in {f"{q.number}番"} for s in res.sections for q in s.questions)


def test_tentative_marker_is_replaced_by_clear_marker():
    # Percakapan contoh diawali "一番好き…" sebelum penanda 1番 yang sebenarnya
    segs, truth = build_exam(example_text="一番好きな料理は何ですか。")
    res = detect_structure(segs, TEMPLATE)
    qs = _questions(res)
    assert res.total_detected == 36
    for m in range(1, 6):
        assert qs[(m, 1)].audio_start == pytest.approx(truth[(m, 1)], abs=0.01)
        assert qs[(m, 1)].marker_text == "1番"


def test_unpunctuated_marker_alone_is_flagged_for_review():
    segs, _ = build_exam()
    for s in segs:
        if s["text"] == "1番":
            s["text"] = "1番好きなのはどれですか"
    res = detect_structure(segs, TEMPLATE)
    assert res.total_detected == 36
    assert res.status == "needs_review"
    assert _questions(res)[(1, 1)].needs_review and not _questions(res)[(1, 2)].needs_review


def test_marker_glued_to_scene_sentence_is_confident():
    """Pola transkrip nyata: 「1番男の人と女の人が話しています」 tanpa tanda baca = penanda soal yang jelas."""
    segs, _ = build_exam()
    for s in segs:
        if s["text"] == "1番":
            s["text"] = "1番男の人と女の人が話しています"
    res = detect_structure(segs, TEMPLATE)
    assert res.total_detected == 36 and res.status == "ready"


def test_template_is_configurable_not_hardcoded():
    tpl = ChoukaiTemplate.from_dict({"code": "n3-sample", "sections": [
        {"mondai": 1, "question_count": 3}, {"mondai": 2, "question_count": 2}]})
    segs, _ = build_exam(tpl)
    res = detect_structure(segs, tpl)
    assert res.status == "ready" and res.total_detected == 5
    assert [len(s.questions) for s in res.sections] == [3, 2]


def test_marker_inside_clip_is_optional():
    segs, _ = build_exam()
    with_marker = _questions(detect_structure(segs, TEMPLATE))[(1, 1)]
    without = _questions(detect_structure(segs, TEMPLATE, DetectionConfig(include_marker_in_clip=False, lead_in_seconds=0)))[(1, 1)]
    assert without.audio_start > with_marker.audio_start == with_marker.marker_start


def test_invalid_template_rejected():
    with pytest.raises(ValueError):
        ChoukaiTemplate.from_dict({"sections": []})
    with pytest.raises(ValueError):
        ChoukaiTemplate.from_dict({"sections": [{"mondai": 2, "question_count": 3}, {"mondai": 1, "question_count": 3}]})


def test_empty_transcript_needs_review():
    res = detect_structure([], TEMPLATE)
    assert res.status == "needs_review" and res.total_detected == 0
    assert all(s.status == "missing" for s in res.sections)


def test_to_dict_is_json_ready():
    segs, _ = build_exam()
    d = detect_structure(segs, TEMPLATE).to_dict()
    assert json.loads(json.dumps(d))["sections"][0]["detected_questions"] == 6


def test_mondai_marker_merged_with_instruction_is_accepted():
    """Transkrip nyata: 「問題1では、まず質問を聞いてください」 dalam satu segmen, sering didahului kalimat lain."""
    tl = Timeline()
    tl.say("これから聴解試験を始めます 問題1では まず質問を聞いてください それから話を聞いて", 8)
    tl.say("例", 1.5)
    tl.say("男の人と女の人が話しています。", 20)
    for mondai in (1, 2):
        if mondai == 2:
            tl.say("問題2では、まず質問を聞いてください。その後、問題用紙のせんたくしを読んでください。", 8)
        for n in range(1, TEMPLATE.section(mondai).question_count + 1):
            tl.say(f"{n}番", 1.5)
            tl.say("大学で男の学生と先生が話しています。この問題はどうですか。", 25)
            tl.silence(12)
    res = detect_structure(tl.segments, TEMPLATE)
    s1, s2 = res.sections[0], res.sections[1]
    assert s1.status == "detected" and s1.detected_questions == 6
    assert s2.status == "detected" and s2.detected_questions == 7
    assert not any(a.code in ("weak_mondai_marker", "mondai_skipped") for a in res.anomalies)


def test_mondai_word_in_conversation_without_instruction_stays_weak():
    tl = Timeline()
    tl.say("問題1", 2)
    tl.say("1番", 1.5)
    tl.say("この件は問題2つあるんですよね。どうしましょうか。", 20)
    res = detect_structure(tl.segments, TEMPLATE)
    assert res.sections[1].status == "missing"


def test_real_2015_transcript_patterns():
    """Potongan pola dari transkrip nyata JLPT N1 Des 2015 (job cf29ff4a): penanda menempel di kalimat lain,
    jeda menjawab di dalam segmen, 問題に (= 問題2) dari ASR, pengumuman jawaban contoh, dan instruksi 「1番2番」."""
    tl = Timeline()
    tl.say("いつでもいいです問題1問題1ではまず質問を聞いてください それから話を聞いて問題用紙の", 19)
    tl.say("最も良いものは3番ですから答えはこのように書きます では始めます1番", 17)
    for n in range(1, 7):
        nxt = f" {n + 1}番会社で男の人と女の人が話しています" if n < 6 else " 問題に問題にではまず質問を聞いてください"
        tl.say("大学で男の留学生と女の学生が話しています 男の留学生はこの後何をしますか", 9)
        tl.say("そうだよねまあ料理しないしいつも空っぽだから 男の留学生はこの後何をしますか" + nxt, 35)
    tl.say("では始めます一番テレビでアナウンサーが女優にインタビューをしています", 17)
    for n in range(2, 8):
        tl.say(f"お恥ずかしいんですがこの先は監督業をと考えています {n}番食品会社で上司と社員が話しています", 30)
    tl.say("ここでちょっと休みましょう 問題3問題3では問題用紙に何も印刷されていません", 30)
    for n in range(1, 7):
        tl.say(f"{n}番 ラジオで女の人が話しています", 30)
    tl.say("問題4問題4では問題用紙に何も印刷されていません まず文を聞いてください", 30)
    tl.say("最も良いものは3番ですから答えはこのように書きます では始めます", 10)
    tl.say("1番中山さん明日の試合出るからには絶対勝てよ", 10)
    for n in range(2, 15):
        tl.say(f"さんこちらこそ大変嬉しく思います{n}番森さんが調べてくれなきゃ", 30)
        tl.say("トラブルの原因わからずじまいだったよ", 15)
    tl.say("問題5問題5では長めの話を聞きます この問題には練習はありません", 24)
    tl.say("問題用紙にメモをとっても構いません 1番2番問題用紙に何も印刷されていません", 12)
    tl.say("では始めます1番会社で男の後輩と女の先輩が話しています", 20)
    tl.say("先輩今度海外のお客様がいらっしゃるので", 120)
    tl.say("2番歴史博物館で職員3人が記念イベントについて話しています", 100)
    tl.say("4歴史に関する展示会をする企画3番", 23)
    tl.say("まず話を聞いてください", 100)
    res = detect_structure(tl.segments, TEMPLATE)
    assert [s.detected_questions for s in res.sections] == [6, 7, 6, 14, 3]
    assert res.status == "ready", [a.message for a in res.anomalies]
    q = _questions(res)
    instr = next(x for x in tl.segments if x["text"].endswith("何も印刷されていません") and "1番2番" in x["text"])
    assert q[(5, 1)].marker_start >= instr["end_time"]               # bukan 「1番2番」 di instruksi
    assert q[(1, 1)].marker_start > 19                                # bukan 「3番です」 jawaban contoh


def test_lead_in_keeps_marker_word_and_ranges_contiguous():
    segs, truth = build_exam()
    res = _detect(segs, TEMPLATE)
    qs = [q for s in res.sections for q in s.questions]
    assert qs[1].audio_start == pytest.approx(truth[(1, 2)] - 1.5)
    for a, b in zip(qs, qs[1:]):
        if a.mondai == b.mondai:
            assert a.audio_end == pytest.approx(b.audio_start)
