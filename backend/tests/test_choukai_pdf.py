"""Ekstraksi PDF Choukai: urutan soal Listening, pilihan deskriptif, jumlah pilihan dari instruksi, sub-soal 質問1/2,
dan tabel kunci 聴解 berdasarkan koordinat (tanpa OCR sungguhan, tanpa jaringan)."""
from app.services import choukai_pdf as cp


def L(text, page=1, conf=0.95):
    return cp.Line(page, text, (0, 0, 10, 10), conf)


# Tata letak mengikuti lembar soal JLPT: 問題 + instruksi, N番, pilihan 1..4; Mondai 3/4 tanpa pilihan tercetak;
# Mondai 5: "1番、2番" berbagi instruksi, 3番 dengan 質問1 dan 質問2 (pilihan sebaris).
LISTENING = [
    L("聴解"), L("(50分)"),
    L("問題1 では、まず質問を聞いてください。それから話を聞いて、問題用紙の (1) から (4) の中から、"),
    L("最もよいものを一つ選んでください。"),
    L("1 番"), L("1 郵便局に不在届を出す"), L("2 管理会社に連絡する"), L("3 友達にかぎを預ける"),
    L("4 冷蔵庫の中身を処分する"),
    L("2 番"), L("1 会合の延期の手続きをする"), L("2資料をコピーする"), L("3 資料の内容を"),
    L("はあくする"), L("4 部長と打ち合わせをする"),
    L("17 / 20"),
    L("問題2 では、まず質問を聞いてください。問題用紙の (1) から (414 の中から、最もよいものを", page=2),
    L("一つ選んでください。", page=2),
    L("1 番", page=2), L("1 家族を テーマにした 作品に出たい", page=2), L("2 監督として映画を作りたい", page=2),
    L("3 映画のきゃくほんを書きたい", page=2), L("4 一人で複数の役を演じたい", page=2),
    L("問題3 では、問題用紙に何も印刷されていません。それから、質問とせんたくしを聞いて、1. から", page=3),
    L("4. の中から、最もよいものを一つ選んでください。", page=3), L("ーメモー", page=3),
    L("問題4 では、まず文を聞いてください。それに対する返事を聞いて、1.から 3.の中から、最もよいものを", page=3),
    L("一つ選んでください。", page=3), L("ーメモー", page=3),
    L("問題5 では、長めの話を聞きます。この問題には練習はありません。", page=3),
    L("1 番、2 番", page=3),
    L("問題用紙に何もいんさつされていません。まず話を聞いてください。それから、1.から 4.の中から、", page=3),
    L("最もよいものを一つ選んでください。", page=3),
    L("3 番", page=3),
    L("まず話を聞いてください。それから、二つの質問を聞いて、それぞれ問題用紙の 1.から 4.の中から、", page=3),
    L("質問 1", page=3), L("1. 中村氏    2. 鈴木氏    3. 山本氏    4.本田氏", page=3),
    L("質問 2", page=3), L("1. 中村氏    2. 鈴木氏    3. 山本氏    4.本田氏", page=3),
]


def test_parse_listening_descriptive_number_and_sub_questions():
    out = cp.parse_listening(LISTENING)
    md = {m.mondai: m for m in out.mondai}
    assert sorted(md) == [1, 2, 3, 4, 5]
    assert md[1].option_count == 4 and md[2].option_count == 4      # "(414" salah baca tetap terbaca 4
    assert md[3].option_count == 4 and md[4].option_count == 3      # Mondai 4: sumber menyatakan 1–3
    items = {(i.mondai, i.number, i.sub): i for i in out.items}
    q11 = items[(1, 1, 0)]
    assert q11.form_type == "descriptive" and [o.text for o in q11.options] == [
        "郵便局に不在届を出す", "管理会社に連絡する", "友達にかぎを預ける", "冷蔵庫の中身を処分する"]
    q12 = items[(1, 2, 0)]
    assert [o.text for o in q12.options][1:3] == ["資料をコピーする", "資料の内容をはあくする"]  # baris lanjutan digabung
    assert items[(2, 1, 0)].options[0].text == "家族をテーマにした作品に出たい"        # celah OCR dihapus
    assert items[(5, 1, 0)].form_type == "number" and items[(5, 1, 0)].option_count == 4
    assert "まず話を聞いて" in items[(5, 2, 0)].instruction
    s1, s2 = items[(5, 3, 1)], items[(5, 3, 2)]
    assert [o.text for o in s1.options] == ["中村氏", "鈴木氏", "山本氏", "本田氏"] == [o.text for o in s2.options]
    assert "二つの質問" in s1.instruction and "二つの質問" in s2.instruction
    assert (5, 3, 0) not in items
    assert not any(k[0] in (3, 4) for k in items)                   # tidak ada soal tercetak: tidak dikarang


def _cell_row(y, values, xs):
    return [cp.Glyph(c, x + i * 5, y, 9) for v, x in zip(values, xs, strict=True) for i, c in enumerate(v)]


def _key_page():
    g: list[cp.Glyph] = []
    # Bagian lain di atas (kosakata) tidak boleh terbaca sebagai kunci 聴解
    g += [cp.Glyph(c, 280 + i * 10, 40, 12) for i, c in enumerate("词汇.语法")]
    g += _cell_row(70, ["问题1", "(1)", "(2)"], [20, 60, 100]) + _cell_row(90, ["9", "9"], [62, 102])
    g += [cp.Glyph(c, 280 + i * 10, 150, 12) for i, c in enumerate("听解")]
    # 問題1 (1)(2), 問題2 (1)(2) di baris yang sama; 問題5 (3) berisi dua angka 1|4 (質問1, 質問2)
    g += _cell_row(200, ["问题1", "(1)", "(2)", "问题2", "(1)", "(2)"], [20, 60, 100, 140, 180, 220])
    g += _cell_row(215, ["2", "3", "4", "1"], [62, 102, 182, 222])
    g += _cell_row(260, ["问题5", "(1)", "(2)", "(3)"], [20, 60, 100, 140])
    g += [cp.Glyph("1", 62, 275, 9), cp.Glyph("2", 102, 275, 9), cp.Glyph("1", 136, 275, 9),
          cp.Glyph("4", 148, 275, 9)]
    return cp.PageInfo(4, "text_layer", kind="answer_key", glyphs=g)


def test_key_table_is_parsed_by_coordinates_and_only_listening():
    k = cp.parse_key_table(_key_page())
    got = {(x.mondai, x.number, x.sub): x.answer for x in k.keys}
    assert got == {(1, 1, 0): 2, (1, 2, 0): 3, (2, 1, 0): 4, (2, 2, 0): 1,
                   (5, 1, 0): 1, (5, 2, 0): 2, (5, 3, 1): 1, (5, 3, 2): 4}
    assert all(x.page == 4 for x in k.keys) and not k.anomalies


def test_key_table_missing_listening_heading_is_reported():
    page = cp.PageInfo(4, "text_layer", glyphs=_cell_row(70, ["问题1", "(1)"], [20, 60]))
    k = cp.parse_key_table(page)
    assert not k.keys and k.anomalies[0]["code"] == "key_listening_table_missing"


def test_classify_pages():
    listen = cp.PageInfo(1, "ocr", lines=LISTENING[:8])
    other = cp.PageInfo(2, "text_layer", lines=[L("問題1 ＿＿の言葉の読み方として最もよいものを選びなさい。")])
    key = cp.PageInfo(3, "text_layer", lines=[L("2015年12月 N1真题答案"), L("听解"),
                                              L("问题1 (1) (2) (3) (4) (5) (6)"), L("233212")])
    assert [cp.classify(p) for p in (listen, other, key)] == ["listening", "other", "answer_key"]
    assert cp.option_count_from("1.から 3.の中から") == 3 and cp.option_count_from("(1) から (4) の中") == 4
