"""Screening JLPT lengkap: section 文字・語彙/文法/読解/聴解 lintas halaman, 読解 N1 tanpa heading, garis bawah 漢字
(scan + OCR nyata), manifest halaman + publish gate, relasi audio 聴解 hanya dengan konfirmasi admin."""
import io
import uuid

import pytest
from sqlalchemy import select

from app.models import ExtractedQuestion, ExtractionJob, Question
from app.services import jlpt_screening as js
from app.services import underline as ul
from tests.conftest import register_admin as register
from tests.test_imports import _upload, no_ai  # noqa: F401
from tests.test_local_ocr import _font, _run_rule, real_ocr

API = "/api/v1/imports"
CS = "/api/v1/content-studio"


# ------------------------------------------------------------------ heading + prompt

@pytest.mark.parametrize("line,code", [
    ("言語知識（文字・語彙）", "moji_goi"),
    ("言語知識 (文字、語彙)", "moji_goi"),
    ("■ 文字・語彙問題", "moji_goi"),
    ("文 法", "grammar"),
    ("読解", "reading"),
    ("聴解", "listening"),
    ("聽解問題", "listening"),          # OCR: 聴 terbaca 聽
    ("N1 聴解試験", "listening"),
    ("言語知識（文字・語彙・文法）・読解", "language_knowledge"),
    ("言語知識（文法）・読解", "grammar_reading"),
])
def test_heading_variants_are_recognized(line, code):
    assert js.detect_heading(line) == code


@pytest.mark.parametrize("line", [
    "この文法は日常会話でよく使われる表現である。",   # kalimat yang memuat 文法 bukan heading
    "1 読解力を高めるためには、多くの文章を読むことが大切だ。",
    "",
])
def test_sentences_are_not_headings(line):
    assert js.detect_heading(line) is None


def test_prompt_rules_keep_text_grammar_out_of_reading():
    assert js.classify_prompt("＿＿＿の言葉の読み方として最もよいものを、1・2・3・4から一つ選びなさい。").qtype == "kanji_reading"
    tg = js.classify_prompt("次の文章を読んで、文章全体の内容を考えて、50から54の中に入る最もよいものを選びなさい。")
    assert tg.group == "grammar" and tg.qtype == "text_grammar"
    rd = js.classify_prompt("次の文章を読んで、後の問いに対する答えとして最もよいものを選びなさい。")
    assert rd.group == "reading"
    assert js.classify_prompt("まず質問を聞いてください。それから話を聞いて").group == "listening"
    assert js.classify_prompt("次の文の（　　）に入れるのに最もよいものを選びなさい。") is None  # ambigu: tidak ditebak


# ------------------------------------------------------------------ timeline, N1 reading, listening

PASSAGE = ("　近年、都市部では若者の読書離れが進んでいると言われる。しかし、実際に調査をしてみると、紙の本を読む時間は"
           "減っているものの、スマートフォンで長い文章を読む時間はむしろ増えているという結果が出た。\n"
           "　筆者は、読書の形が変わっただけで、文章を読む力そのものが失われたわけではないと考えている。大切なのは、"
           "媒体ではなく、読んだ内容について自分で考える時間を持つことだろう。そのような時間こそが、思考を深めるのである。"
           "読書の価値は、ページ数ではなく、そこから何を得たかで測られるべきだ。\n"
           "　もちろん、画面で読む文章には短いものが多く、まとまった論理を追う経験が不足するという指摘もある。"
           "短い情報を次々に読むことに慣れると、一つの問題についてじっくり考える習慣が身につきにくいからだ。"
           "だからこそ、学校や家庭では、長い文章を最後まで読み通し、その内容について話し合う機会を意識して作る必要がある。"
           "読む力を育てるのは、本の形ではなく、読んだ後の対話なのである。私たちは、そのことをもう一度考えてみる"
           "べきではないだろうか。読書の習慣は、一人ひとりの生活の中で少しずつ形作られていくものだからである。")


def _unit(i, page, text, status="done", **kw):
    return {"index": i, "kind": "scan", "pages": [page], "status": status, "text": f"[[HALAMAN {page}]]\n{text}",
            "method": "local_ocr", "ocr_confidence": 0.9, **kw}


def _cand(cid, unit, line, page, category="vocabulary", prompt=None, stem="文", options=4, underlined=None, target=None):
    return js.Cand(cid, unit, line, page, cid, None, category, None, prompt, stem, options, target, underlined or [],
                   False, 0.9, 0.55)


def test_n1_long_passage_without_heading_is_reading_and_shared():
    units = [_unit(0, 1, "問題1 ＿＿＿の言葉の読み方として最もよいものを、1・2・3・4から一つ選びなさい。\n1 友人に頼まれた。\n"
                         "1 a 2 b 3 c 4 d"),
             _unit(1, 2, PASSAGE + "\n1 筆者の考えに合うものはどれか。\n1 a 2 b 3 c 4 d\n"
                         "2 そのような時間とは何か。\n1 a 2 b 3 c 4 d")]
    cands = [_cand("k1", 0, 2, 1, "kanji", underlined=[{"text": "頼"}]),
             _cand("r1", 1, 5, 2, "grammar"), _cand("r2", 1, 7, 2, "vocabulary")]
    res, summary = js.screen(units, cands, level=1)
    assert res["k1"].group == "moji_goi" and res["k1"].question_type == "kanji_reading"
    assert res["r1"].group == "reading" and res["r1"].category == "reading"
    assert any(e.startswith("n1_reading_fallback") for e in res["r1"].evidence)
    assert res["r1"].passage_id == res["r2"].passage_id is not None
    assert any(f["code"] == "section_from_passage" for f in res["r1"].flags)   # tidak diam-diam: tetap ditinjau
    [p] = summary["passages"]
    assert p["question_ids"] == ["r1", "r2"] and p["role"] == "reading"   # satu passage, dua soal


def test_long_grammar_sentence_is_not_reading():
    long_sentence = "彼は" + "非常に忙しい毎日を送っているにもかかわらず、" * 6 + "ジムに通っている。"
    units = [_unit(0, 1, "問題5 次の文の（　　）に入れるのに最もよいものを選びなさい。\n" + long_sentence + "\n"
                         "26 彼は忙しい（　　）、ジムに通う。\n1 a 2 b 3 c 4 d")]
    res, summary = js.screen(units, [_cand("g1", 0, 3, 1, "grammar")], level=1)
    assert res["g1"].group != "reading" and summary["passages"] == [] or summary["passages"][0]["role"] != "reading"


def test_section_timeline_crosses_pages_and_listening_requires_audio():
    units = [_unit(0, 1, "文法\n問題5 次の文の（　　）に入れるのに最もよいものを選びなさい。\n1 a（　）b\n1 x 2 y 3 z 4 w"),
             _unit(1, 2, "2 c（　）d\n1 x 2 y 3 z 4 w"),
             _unit(2, 3, "聴解\n問題1 まず質問を聞いてください。トラック 12\n1 ばんごう\n1 x 2 y 3 z 4 w")]
    cands = [_cand("a", 0, 3, 1), _cand("b", 1, 1, 2), _cand("l", 2, 3, 3)]
    res, summary = js.screen(units, cands, level=1)
    assert res["a"].group == res["b"].group == "grammar"     # section aktif lintas halaman
    assert res["b"].category == "grammar"
    assert res["l"].group == "listening" and res["l"].requires_audio and res["l"].audio_track_refs == ["12"]
    assert any(f["code"] == "audio_link_required" for f in res["l"].flags)
    assert [s["code"] for s in summary["sections"]] == ["grammar", "listening"]
    assert summary["sections"][0]["start_page"] == 1 and summary["sections"][0]["end_page"] == 3


def test_heading_conflict_goes_to_review_not_silent_override():
    units = [_unit(0, 1, "文法\n問題1 ＿＿＿の言葉の読み方として最もよいものを選びなさい。\n1 友人\n1 x 2 y 3 z 4 w")]
    res, _ = js.screen(units, [_cand("c", 0, 3, 1, underlined=[{"text": "友人"}])], level=1)
    assert res["c"].group == "grammar" and any(f["code"] == "section_conflict" for f in res["c"].flags)


def test_missing_underline_on_kanji_reading_is_flagged_and_lowers_confidence():
    units = [_unit(0, 1, "問題1 ＿＿＿の言葉の読み方として最もよいものを選びなさい。\n1 友人\n1 x 2 y 3 z 4 w")]
    with_ul, _ = js.screen(units, [_cand("c", 0, 2, 1, underlined=[{"text": "友人"}])], level=1)
    without, _ = js.screen(units, [_cand("c", 0, 2, 1)], level=1)
    assert any(f["code"] == "underline_missing" for f in without["c"].flags)
    assert without["c"].confidence < with_ul["c"].confidence


def test_page_manifest_accounts_every_page():
    units = [_unit(0, 1, "問題1 テスト"), _unit(1, 2, ""), _unit(2, 3, "", status="failed", error="OCR gagal")]
    man = js.page_manifest(units, page_count=4)
    assert [p["status"] for p in man["pages"]] == ["extracted", "blank_or_noncontent", "failed", "not_processed"]
    assert man["blocking_pages"] == [3, 4] and man["complete"] is False
    assert js.page_manifest(units, 4, acknowledged=[3, 4])["complete"] is True


# ------------------------------------------------------------------ underline geometry

def _line_image(underline: tuple[int, int] | None, border=False):
    from PIL import Image, ImageDraw
    img = Image.new("L", (900, 200), 255)
    d = ImageDraw.Draw(img)
    boxes = []
    for i in range(10):          # 10 "huruf" 40x40 px berderet
        x = 100 + i * 44
        d.rectangle((x + 6, 60, x + 34, 96), outline=0, width=3)
        boxes.append(ul.Box(x + 20, 78, 40))
    if underline:
        a, b = underline
        d.rectangle((100 + a * 44, 104, 100 + b * 44 - 4, 106), fill=0)
    if border:
        d.rectangle((10, 106, 890, 108), fill=0)
    return img, boxes


def test_underline_geometry_marks_only_covered_glyphs():
    img, boxes = _line_image((3, 5))
    marks = ul.detect_line(img, boxes)
    assert [i for i, f in enumerate(marks.flags) if f] == [3, 4]
    chars = list("友人にピアノの伴奏を")
    assert ul.wrap(chars, marks.flags) == "友人に<u>ピア</u>ノの伴奏を"


def test_glyph_strokes_and_table_borders_are_not_underlines():
    img, boxes = _line_image(None)
    assert not any(ul.detect_line(img, boxes).flags)          # sisi bawah kotak huruf bukan garis bawah
    img, boxes = _line_image(None, border=True)
    marks = ul.detect_line(img, boxes)
    assert not any(marks.flags) and marks.ambiguous            # garis tabel: ambigu, tidak ditebak


def test_strip_markup_keeps_offsets_and_mark_text_skips_duplicates():
    plain, spans = ul.strip("友人にピアノの<u>伴奏</u>を頼まれた。")
    assert plain == "友人にピアノの伴奏を頼まれた。" and spans == [(7, 9, "伴奏")]
    text, amb = ul.mark_text("伴奏を頼む。伴奏者。指揮", ["伴奏", "指揮"])
    assert text == "伴奏を頼む。伴奏者。<u>指揮</u>" and amb == ["伴奏"]


# ------------------------------------------------------------------ end-to-end dengan OCR nyata

KANJI_PAGE = [
    "問題1 ＿＿＿の言葉の読み方として最もよいものを、1・2・3・4から一つ選びなさい。",
    "1 友人にピアノの伴奏を頼まれた。",
    "1 はんそう 2 ばんそう 3 はんそ 4 ばんそ",
    "2 名探偵の推理で事件は無事に解決した。",
    "1 しんり 2 すいり 3 どうり 4 ろんり",
]


def _kanji_scan() -> bytes:
    from PIL import Image, ImageDraw, ImageFont
    font = ImageFont.truetype(_font(), 40)
    img = Image.new("L", (1654, 2339), 255)
    d = ImageDraw.Draw(img)
    for i, line in enumerate(KANJI_PAGE):
        y = 150 + i * 90
        d.text((100, y), line, font=font, fill=0)
        target = {1: "伴奏", 3: "推理"}.get(i)
        if target:
            x0 = 100 + d.textlength(line[:line.index(target)], font=font)
            x1 = x0 + d.textlength(target, font=font)
            d.rectangle((x0, y + 50, x1, y + 52), fill=0)       # garis bawah di bawah kata target
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "PDF", resolution=200)
    return buf.getvalue()


@real_ocr
def test_scanned_kanji_underline_survives_ocr_into_target_text(client, no_ai, db):
    register(client)
    doc = _upload(client, name="10-7.pdf", data=_kanji_scan()).json()
    job = _run_rule(client, doc["id"])
    assert job["status"] == "awaiting_review", job
    assert job["page_manifest"]["complete"] and job["page_manifest"]["pages"][0]["status"] == "extracted"
    items = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"]
    by_num = {c["number"]: c for c in items}
    q1 = by_num["1"]
    assert q1["data"]["target_text"] == "伴奏", q1["source_excerpt"]
    assert "<u>" not in q1["data"]["stem_ja"] and "伴奏" in q1["data"]["stem_ja"]
    assert q1["raw"]["underlined_spans"][0]["text"] == "伴奏"
    assert by_num["2"]["data"]["target_text"] == "推理"
    sc = q1["screening"]
    assert sc["group"] == "moji_goi" and q1["data"]["category"] == "kanji" and "underline_detected" in sc["evidence"]
    assert q1["data"]["correct_position"] is None            # kunci tidak dikarang
    assert any(f["code"] == "no_answer_key" for f in sc["flags"])
    assert q1["confidence"] > 0.7
    # rescreen idempotent
    again = client.post(f"{API}/jobs/{job['id']}/rescreen").json()
    assert again["screening"]["group_counts"] == job["screening"]["group_counts"]
    # baca ulang halaman scan dalam job yang sama: kandidat pending diganti, tidak digandakan
    assert client.post(f"{API}/candidates/reject", json={"ids": [by_num["2"]["id"]]}).status_code == 200
    r = client.post(f"{API}/jobs/{job['id']}/reprocess", json={"scope": "scans"})
    assert r.status_code == 200, r.text
    job2 = client.get(f"{API}/jobs/{job['id']}").json()
    for _ in range(10):
        if job2["status"] not in ("queued", "extracting", "detecting", "structuring"):
            break
        job2 = client.post(f"{API}/jobs/{job['id']}/step").json()
    assert job2["status"] == "awaiting_review"
    items2 = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"]
    assert sum(1 for c in items2 if c["review_status"] == "pending" and c["number"] == "1") == 1
    assert sum(1 for c in items2 if c["review_status"] == "rejected") == 1
    assert client.post(f"{API}/jobs/{job['id']}/reprocess", json={"scope": "failed"}).status_code == 422


# ------------------------------------------------------------------ API: manifest gate + audio link

LISTEN_TXT = """聴解
問題1 まず質問を聞いてください。それから話を聞いて、問題用紙の1から4の中から、最もよいものを一つ選んでください。
1 男の人はこのあと何をしますか。
1 しりょうをつくる 2 かいぎにでる 3 でんわをする 4 メールをおくる
"""


def test_listening_candidate_needs_confirmed_audio_and_gate_blocks(client, no_ai, db, tmp_path):
    from tests.test_media import MP3
    from tests.conftest import promote  # noqa: F401
    register(client)
    doc = _upload(client, name="choukai.txt", data=LISTEN_TXT.encode()).json()
    job = _run_rule(client, doc["id"])
    [c] = client.get(f"{API}/jobs/{job['id']}/candidates").json()["items"]
    assert c["screening"]["group"] == "listening" and c["screening"]["requires_audio"]
    assert c["data"]["category"] == "listening"
    mid = client.get(f"{CS}/by-file/document/{doc['id']}").json()["id"]
    # paket tanpa audio: soal 聴解 memblokir publish
    d = client.get(f"{CS}/items/{mid}").json()
    chk = next(x for x in d["checklist"] if x["id"] == "listening_audio")
    assert chk["ok"] is False and chk["blocking"] and "no audio" in chk["message"]
    assert client.get(f"{API}/jobs/{job['id']}/audio").json()["items"] == []
    # audio dilampirkan ke paket, lalu admin menghubungkan audio + rentang ke soal
    audio = client.post("/api/v1/media/assets/upload", files={"file": ("track12.mp3", MP3, "audio/mpeg")},
                        data={"kind": "audio"}).json()
    assert client.post(f"{CS}/items/{mid}/files", json={"source": "media", "file_id": audio["id"],
                                                        "role": "primary_audio"}).status_code == 200
    [a] = client.get(f"{API}/jobs/{job['id']}/audio").json()["items"]
    assert a["asset_id"] == audio["id"] and a["segments"] == []
    data = dict(c["data"])
    bad = client.patch(f"{API}/candidates/{c['id']}", json={**data, "audio_asset_id": audio["id"],
                                                           "audio_start_ms": 5000, "audio_end_ms": 1000})
    assert bad.status_code == 422
    ok = client.patch(f"{API}/candidates/{c['id']}", json={**data, "audio_asset_id": audio["id"],
                                                          "audio_start_ms": 0, "audio_end_ms": 400}).json()
    assert "audio_link_required" in ok["screening"]["resolved"]
    r = client.post(f"{API}/candidates/approve", json={"ids": [c["id"]]}).json()
    assert r["approved"] == 1
    q = db.get(Question, uuid.UUID(r["question_ids"][0]))
    assert str(q.audio_asset_id) == audio["id"] and (q.audio_start_ms, q.audio_end_ms) == (0, 400)
    d = client.get(f"{CS}/items/{mid}").json()
    assert next(x for x in d["checklist"] if x["id"] == "listening_audio")["ok"] is True


def test_failed_page_blocks_until_acknowledged(client, no_ai, db):
    from tests.test_imports import SAMPLE
    register(client)
    doc = _upload(client, name="latihan.txt", data=SAMPLE.encode()).json()
    job = _run_rule(client, doc["id"])
    row = db.get(ExtractionJob, uuid.UUID(job["id"]))
    units = list(row.pages)
    units.append({"index": len(units), "kind": "scan", "pages": [2], "status": "failed", "error": "OCR gagal",
                  "questions": 0, "method": "local_ocr", "text": ""})
    row.pages = units
    db.commit()
    mid = client.get(f"{CS}/by-file/document/{doc['id']}").json()["id"]
    d = client.get(f"{CS}/items/{mid}").json()
    pages = next(x for x in d["checklist"] if x["id"] == "pages")
    assert pages["ok"] is False and pages["blocking"] and "page 2" in pages["message"]
    assert client.post(f"{API}/jobs/{job['id']}/acknowledge-pages", json={"pages": [1], "note": "x" * 5}).status_code == 422
    out = client.post(f"{API}/jobs/{job['id']}/acknowledge-pages", json={"pages": [2], "note": "sampul rusak"}).json()
    assert out["page_manifest"]["complete"] is True
    d = client.get(f"{CS}/items/{mid}").json()
    assert next(x for x in d["checklist"] if x["id"] == "pages")["ok"] is True
    assert db.scalar(select(ExtractedQuestion.id).limit(1)) is not None


def test_new_mondai_instruction_supersedes_old_heading_with_review_flag():
    units = [_unit(0, 1, "文法\n問題5 次の文の（　　）に入れるのに最もよいものを選びなさい。\n26 a（　）b\n1 x 2 y 3 z 4 w\n"
                         "問題8 次の文章を読んで、後の問いに対する答えとして最もよいものを選びなさい。\n" + PASSAGE +
                         "\n50 筆者の考えはどれか。\n1 x 2 y 3 z 4 w")]
    lines = units[0]["text"].splitlines()
    q50 = next(i for i, ln in enumerate(lines) if ln.startswith("50"))
    res, summary = js.screen(units, [_cand("g", 0, 4, 1), _cand("r", 0, q50, 1)], level=1)
    assert res["g"].group == "grammar"
    assert res["r"].group == "reading" and res["r"].category == "reading" and res["r"].passage_id
    codes = [f["code"] for f in res["r"].flags]
    assert "heading_superseded" in codes and codes.count("heading_superseded") == 1
