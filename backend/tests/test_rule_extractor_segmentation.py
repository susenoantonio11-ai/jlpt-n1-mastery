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


# ---- format hasil OCR nyata (kotak nomor hilang/terbaca salah, spasi hilang, lintas halaman) -------------------

OCR_LIKE = """[[HALAMAN 1]]
問題1 ＿＿＿の言葉の読み方として最もよいものを、1・2・3・4から一つ選びなさい。
1会議は予定どおり<u>終了</u>した。
1しゅうりょう 2しゅりょう 3しゅうりょ 4しゅりょ
③新しい制度を<u>導入</u>する。
1どうにゅう 2とうにゅう 3どうにゅ 4とうにゅ
問題2 （　　）に入れるのに最もよいものを、1・2・3・4から一つ選びなさい。
4彼は（　　）な性格で、だれとでもすぐ仲良くなる。
1 気さく 2 頑固 3 臆病 4 内気
この町は、昔から（ ）産業で知られている。
1伝統 2伝説3伝達 4伝言
6祖父は毎朝（　　）散歩に出かける。
1かならず 2 たとえ
3まるで 4いかにも
問題3 次の文の★に入る最もよいものを、1・2・3・4から一つ選びなさい。
(問題例)
あそこで ★ は山田さんです。
1テレビ 2見ている 3を 4人
(解答の仕方)
1．正しい文はこうです。
7駅前の ★
[[HALAMAN 2]]
/ 2 /
店はいつも混んでいる。
1新しく 2できた 3ラーメン 4の
問題4 次の文章を読んで、（8）から（9）の中に入る最もよいものを選びなさい。
父はいつも（8）。そして（9）。
8 1笑っていた 2怒っていた 3泣いていた 4黙っていた
9 1 出かけた 2 帰ってきた
3 眠った 4 食べた
聴解
問題1
1番
1 駅に行く 2 銀行に行く
3 店に行く 4 家に帰る
2 番
1本を買う 2本を借りる 3本を返す 4本を読む
"""


def test_ocr_like_page_every_question_is_its_own_record():
    res = rx.extract(OCR_LIKE)
    qs = {q.number: q for q in res.questions}
    assert list(qs) == ["1", "3", "4", "5", "6", "7", "8", "9", "1番", "2番"], list(qs)
    assert all(len(q.options) == 4 for q in res.questions)
    # kotak nomor 3 terbaca "③": tetap soal 3, pilihan tidak tercampur
    assert qs["3"].stem_ja.startswith("新しい制度を") and qs["3"].options[0] == "どうにゅう"
    # soal tanpa nomor terbaca: nomor disimpulkan dari urutan dan DITANDAI untuk ditinjau
    assert qs["5"].uncertain_spans and qs["5"].options == ["伝統", "伝説", "伝達", "伝言"]
    # pilihan 2x2 dan pilihan yang menempel ("2伝説3伝達")
    assert qs["6"].options == ["かならず", "たとえ", "まるで", "いかにも"]
    # blok contoh (問題例) bukan soal; soal 7 berlanjut ke halaman 2 tanpa terpotong nomor halaman
    assert "あそこで" not in "".join(q.stem_ja for q in res.questions)
    assert qs["7"].stem_ja == "駅前の ★店はいつも混んでいる。" and qs["7"].page == 1
    assert qs["7"].options == ["新しく", "できた", "ラーメン", "の"]
    # rumpang wacana: "8 1… 2… 3… 4…" = soal 8 dengan stem (8)
    assert qs["8"].stem_ja == "（8）" and qs["8"].question_type == "text_grammar"
    assert qs["9"].options == ["出かけた", "帰ってきた", "眠った", "食べた"] and qs["9"].page == 2
    # 聴解: "N番" jadi soal listening sendiri, "2 番" tidak bocor menjadi pilihan ke-5 soal 1番
    assert qs["1番"].category.value == "listening" and qs["1番"].options[3] == "家に帰る"
    assert qs["2番"].options == ["本を買う", "本を借りる", "本を返す", "本を読む"]


def test_lost_box_digit_is_corrected_from_sequence_and_flagged():
    text = """24 1 a 2 b 3 c 4 d
25彼の話は（　　）信じられない。
1とても 2まるで 3どうも 4たとえ
6雨が（　　）、試合は続けられた。
1降っても 2降れば 3降るなら 4降ったら
"""
    qs = {q.number: q for q in rx.extract(text).questions}
    assert "26" in qs and "6" not in qs
    assert any("dikoreksi" in u for u in qs["26"].uncertain_spans)


def test_section_label_and_footer_never_glued_to_options():
    text = """問題7 次の文章を読んで、選びなさい。
45 1育ち続けるのだそうだ 2育ち続けるというのだ
3育ち続けるからかもしれない 4育ち続けるに違いない
読解
問題8 次の文章を読んで、後の問いに対する答えとして最もよいものを、1・2・3・4から一つ
選びなさい。
"""
    q = rx.extract(text).questions[0]
    assert q.options[3] == "育ち続けるに違いない"


def test_state_carries_section_numbering_and_unfinished_question_across_pages():
    p2 = """問題5 次の文の（　　）に入れるのに最もよいものを、1・2・3・4から一つ選びなさい。
29雨の日は（　　）家で本を読む。
1たいてい 2 まるで 3たとえ 4どうも
30 (会社で)
山田「この資料、だれが作ったの？」
田中「わたしです。よく（　　）よ。」
/ 2 /"""
    p3 = """1できました 2できています 3できません 4できるか
1彼は（　　）来なかった。
1とうとう 2まさか 3たとえ 4どうか
聴解
1番
1 駅 2 店 3 家 4 学校
"""
    r2, st = rx.extract_with_state(p2, page=2)
    assert [q.number for q in r2.questions] == ["29"]
    assert st["last_num"] == 29 and st["section"] == "問題5" and st["carry"] and st["carry_page"] == 2
    r3, st3 = rx.extract_with_state(p3, page=3, state=st)
    qs = {q.number: q for q in r3.questions}
    # soal 30 dimulai di halaman 2, pilihannya di halaman 3: satu record utuh, halaman asal 2
    assert qs["30"].page == 2 and qs["30"].options[0] == "できました" and "山田" in qs["30"].stem_ja
    assert qs["30"].section == "問題5"
    # kotak 31 terbaca "1": dikoreksi dari urutan halaman sebelumnya
    assert "31" in qs and any("dikoreksi" in u for u in qs["31"].uncertain_spans)
    assert st3["listening"] is True and "1番" in qs
    # tanpa state, halaman 3 sendirian tetap tidak menghasilkan soal dari baris pilihan yatim
    assert "30" not in {q.number for q in rx.extract(p3, page=3).questions}
