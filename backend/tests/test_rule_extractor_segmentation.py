"""Regresi segmentasi soal: satu nomor soal = satu record, tanpa teks/pilihan soal lain yang bocor.

Teks di sini dibuat sendiri (bukan kutipan soal resmi) tapi meniru tata letak 問題4 用法 hasil OCR:
nomor berkurung siku menempel ke kata yang diuji ([24]もはや), lalu empat pilihan berupa kalimat penuh.
"""
from app.services import rule_extractor as rx

USAGE_PAGE = """[[HALAMAN 4]]
問題4 次の言葉の使い方として最もよいものを、1・2・3・4から一つ選びなさい。
[24]もはや
1. 新しい技術が広まり、昔のやり方はもはや役に立たない。
2. 雨が降りそうなので、もはや傘を持って出かけた。
3. 彼はもはや毎朝公園を走っている。
4. 工場が直れば、品不足はもはや解消される見込みだ。
[25]はなはだしい
1. 駅前の再開発で、町の様子ははなはだしく変わった。
2. 彼の思い違いもはなはだしい。
3. 今日ははなはだしい天気で気持ちがいい。
4. 子どもたちがはなはだしく遊んでいる。
問題5 次の文の（　　）に入れるのに最もよいものを、1・2・3・4から一つ選びなさい。
26　会議は予定より（　　）早く終わった。
1 だいぶ　2 まるで　3 たとえ　4 いかにも
"""


def _by_number(res):
    return {q.number: q for q in res.questions}


def test_bracketed_numbers_split_into_separate_questions():
    res = rx.extract(USAGE_PAGE)
    qs = _by_number(res)
    assert set(qs) == {"24", "25", "26"}, [q.number for q in res.questions]

    q24, q25 = qs["24"], qs["25"]
    assert q24.stem_ja == "もはや"
    assert q25.stem_ja == "はなはだしい"
    assert len(q24.options) == 4 and len(q25.options) == 4
    # tidak ada kebocoran: stem/pilihan [24] tidak memuat apa pun dari [25], begitu juga sebaliknya
    assert all("はなはだし" not in o for o in q24.options)
    assert all("もはや" not in o for o in q25.options)
    assert q24.options[3].startswith("工場が直れば")
    assert q25.options[0].startswith("駅前の再開発")
    # 用法: kata yang diuji = target, kategori usage, section dan halaman benar
    assert q24.target_text == "もはや" and q25.target_text == "はなはだしい"
    assert q24.question_type == "usage" and q24.section == "問題4" and q24.page == 4


def test_next_mondai_header_not_glued_to_previous_question():
    qs = _by_number(rx.extract(USAGE_PAGE))
    q25, q26 = qs["25"], qs["26"]
    assert all("問題5" not in o and "入れる" not in o for o in q25.options)
    assert q25.options[3] == "子どもたちがはなはだしく遊んでいる。"
    assert q26.section == "問題5"
    assert q26.options == ["だいぶ", "まるで", "たとえ", "いかにも"]
    assert "問題" not in q26.stem_ja


def test_option_lines_are_not_mistaken_for_questions():
    numbers = [q.number for q in rx.extract(USAGE_PAGE).questions]
    assert "1" not in numbers and "4" not in numbers


def test_wrapped_long_option_is_joined_but_stops_at_next_question():
    text = """問題4 次の言葉の使い方として最もよいものを、1・2・3・4から一つ選びなさい。
［30］ ひたすら
1. 試験に合格するために、彼は
ひたすら勉強を続けた。
2. ひたすらの雨で試合が中止になった。
3. この店の料理はひたすらおいしい。
4. 道がひたすらなので迷わなかった。
［31］ いたわる
1. 年をとった両親をいたわる。
2. 古い机をいたわって捨てた。
3. 時間をいたわって早めに出た。
4. 雨が窓をいたわっている。
"""
    qs = _by_number(rx.extract(text))
    assert set(qs) == {"30", "31"}
    assert qs["30"].options[0] == "試験に合格するために、彼はひたすら勉強を続けた。"
    assert len(qs["31"].options) == 4 and qs["31"].stem_ja == "いたわる"


def test_question_without_options_does_not_swallow_next_question():
    text = """[40]あっけない
[41]ぎこちない
1. 慣れない靴で歩き方がぎこちない。
2. ぎこちない空が広がる。
3. ぎこちない水を飲んだ。
4. 料理がぎこちなく煮えた。
"""
    qs = _by_number(rx.extract(text))
    assert "41" in qs and qs["41"].stem_ja == "ぎこちない"
    assert "40" not in qs or "ぎこちない" not in qs["40"].stem_ja


def test_box_number_without_brackets_still_starts_new_question():
    # OCR kadang membuang kotak nomor: "25はなはだしい" harus tetap jadi soal sendiri
    text = USAGE_PAGE.replace("[25]", "25")
    qs = _by_number(rx.extract(text))
    assert set(qs) == {"24", "25", "26"}
    assert qs["24"].options[3] == "工場が直れば、品不足はもはや解消される見込みだ。"
    assert qs["25"].stem_ja == "はなはだしい" and len(qs["25"].options) == 4


def test_completeness_metric_flags_merged_question():
    from scripts.ocr_benchmark import question_completeness
    exp = {"24": 4, "25": 4, "26": 4}
    assert question_completeness(USAGE_PAGE, 4, exp)["complete"] == 3
    merged = USAGE_PAGE.replace("[25]はなはだしい", "")   # baris nomor hilang -> soal 25 tidak ada
    qc = question_completeness(merged, 4, exp)
    assert qc["complete"] < 3 and any(p["number"] == "25" for p in qc["problems"])


def test_short_options_never_absorb_following_key_section():
    text = """3. 社長の許可（　　）、この部屋には入れない。
① なしには
② ばかりか
③ のみならず
④ をよそに
【解答】
3-1
"""
    res = rx.extract(text)
    assert res.questions[0].options[3] == "をよそに"
    assert [(k.number, k.position) for k in res.answer_key] == [("3", 1)]
