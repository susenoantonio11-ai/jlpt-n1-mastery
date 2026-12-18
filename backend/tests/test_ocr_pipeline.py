"""Pipeline OCR hybrid (docs/36): routing halaman PyMuPDF, koreksi Jepang deterministik, cross-check, preprocessing
terjaga, garis bawah + offset, provenance di callback, dan manifest halaman (needs_review memblokir Ready).

Test yang memakai model PP-OCRv6 asli hanya jalan bila OCR_TEST_MODEL_DIR berisi model (CI mengunduhnya sekali
dan menyimpannya di cache). Test lain murni dan selalu jalan."""
import io
import os
import uuid
from pathlib import Path

import pytest

from app.models import ExtractionJob
from app.services import jlpt_screening as js
from app.services import ocr_dispatch
from app.services import ocr_pipeline as op
from tests.test_local_ocr import DOCS, H, SAMPLE, _font, _start_scan_job, no_ai, worker  # noqa: F401

pymupdf = pytest.importorskip("pymupdf")
from app.services import page_router as pr  # noqa: E402

API = "/api/v1/imports"
MODEL_DIR = os.environ.get("OCR_TEST_MODEL_DIR")


def _has_models() -> bool:
    if not MODEL_DIR:
        return False
    try:
        import cv2  # noqa: F401
        import rapidocr  # noqa: F401
    except ImportError:
        return False
    from app.services import ocr_models as om
    try:
        om.ensure_set("small", Path(MODEL_DIR), download=False)
        return True
    except om.ModelUnavailable:
        return False


real_models = pytest.mark.skipif(not _has_models() or _font() is None,
                                 reason="model PP-OCRv6 (OCR_TEST_MODEL_DIR) atau font Jepang tidak tersedia")


# ------------------------------------------------------------------ dokumen uji

def _scan_png(lines: list[str], size: int = 40, underline: str | None = None, angle: float = 0.0) -> bytes:
    from PIL import Image, ImageDraw, ImageFont
    font = ImageFont.truetype(_font(), size)
    img = Image.new("L", (2000, 1400), 255)
    d = ImageDraw.Draw(img)
    for i, line in enumerate(lines):
        y = 100 + i * int(size * 2)
        d.text((100, y), line, font=font, fill=0)
        if underline and underline in line:
            x0 = 100 + d.textlength(line[:line.index(underline)], font=font)
            x1 = x0 + d.textlength(underline, font=font)
            d.line([(x0, y + size + 6), (x1, y + size + 6)], fill=0, width=3)
    if angle:
        img = img.rotate(angle, expand=False, fillcolor=255, resample=Image.BICUBIC)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()


def _pdf(digital: list[str] | None = None, image: bytes | None = None, image_rect=None, broken: bool = False) -> bytes:
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)
    if digital:
        y = 60
        for line in digital:
            page.insert_text((50, y), line, fontname="japan", fontsize=11)
            y += 20
    if broken:
        page.insert_text((50, 60), "\ufffd" * 40 + "abc", fontsize=11)
    if image:
        page.insert_image(pymupdf.Rect(*(image_rect or (0, 0, 595, 842))), stream=image)
    return doc.tobytes()


# ------------------------------------------------------------------ routing

@pytest.mark.skipif(_font() is None, reason="font Jepang tidak terpasang")
def test_page_router_digital_scan_mixed_blank():
    text = ["問題1 次の文の（　　）に入れるのに最もよいものを、一つ選びなさい。", "1. 彼は忙しい（　　）、毎日ジムに通っている。"]
    img = _scan_png(["問題5 次の文章を読んで、後の問いに答えなさい。"])
    digital = pr.route_document(_pdf(digital=text))[0]
    assert digital.route == "digital" and digital.text_valid and not digital.ocr_regions
    scan = pr.route_document(_pdf(image=img))[0]
    assert scan.route == "scan" and scan.image_coverage > 0.4 and scan.ocr_regions
    mixed = pr.route_document(_pdf(digital=text, image=img, image_rect=(40, 300, 560, 700)))[0]
    assert mixed.route == "mixed" and len(mixed.ocr_regions) == 1
    x0, y0, x1, y1 = mixed.ocr_regions[0]
    assert (round(x0), round(x1)) == (40, 560) and 300 <= y0 < y1 <= 700  # gambar dipasang proporsional
    blank = pr.route_document(_pdf())[0]
    assert blank.route == "blank" and not blank.ocr_regions
    # text layer rusak (karakter pengganti, font tanpa ToUnicode) tidak dipercaya: dibaca OCR
    assert pr.route_document(_pdf(broken=True, image=img))[0].route == "scan"


def test_text_layer_validity():
    assert pr.text_is_valid("次の文の（　　）に入れるのに最もよいものを選びなさい。")
    assert not pr.text_is_valid("\ufffd\ufffd\ufffd\ufffd" * 10 + "あいう")
    assert not pr.text_is_valid("only latin text here")


@pytest.mark.skipif(_font() is None, reason="font Jepang tidak terpasang")
def test_document_reader_sends_mixed_pages_to_ocr_with_route():
    from app.services.document_reader import read_units
    text = ["問題1 次の文の（　　）に入れるのに最もよいものを、一つ選びなさい。"] * 2
    img = _scan_png(["問題5 次の文章を読んで、後の問いに答えなさい。"])
    doc = pymupdf.open()
    for data in (_pdf(digital=text), _pdf(digital=text, image=img, image_rect=(40, 300, 560, 700)), _pdf(image=img)):
        doc.insert_pdf(pymupdf.open(stream=data, filetype="pdf"))
    units, n, _ = read_units(doc.tobytes(), "application/pdf", 50)
    assert n == 3
    kinds = [(u.kind, u.pages, (u.route or {}).get("route")) for u in units]
    assert kinds == [("text", [1], None), ("scan", [2], "mixed"), ("scan", [3], "scan")]
    assert "問題1" in units[0].text


# ------------------------------------------------------------------ koreksi deterministik + pemicu

def test_jp_fixups_choon_ichi_and_dashes():
    assert op.jp_fixups("Eメ一ル hakubutsukan")[0] == "Eメール hakubutsukan"
    assert op.jp_fixups("しかし、ー見地味な")[0] == "しかし、一見地味な"
    assert op.jp_fixups("電話：091—568—1153 中川5一6-1")[0] == "電話：091－568－1153 中川5－6－1"
    for keep in ("一足飛びに", "コンピュータ一台", "データベース", "第一回", "メジャーな", "1・2・3・4"):
        assert op.jp_fixups(keep) == (keep, [])


def test_triggers_non_jis_kana_size_brackets_structure():
    assert op.non_jis("2. 压迫") == ["压"] and op.non_jis("2. 圧迫") == []
    assert op.kana_size_only("きようぶん", "きょうぶん") and op.kana_size_only("アン", "ァン")
    assert not op.kana_size_only("きょうぶん", "きょうふん")
    assert op._KANA_SIZE_RISK.search("3.きようぶん") and not op._KANA_SIZE_RISK.search("3.きょうぶん")
    assert op.unbalanced("41]から45]の中に") and not op.unbalanced("[41]から[45]の中に")
    lines = [op.OcrLine(t, [0, i * 10, 100, i * 10 + 8], 0.99) for i, t in enumerate(
        ["[1]決勝の試合", "1.こうふん 2.きょうふん 4.すみやか 4.ささやか", "[3]地域の産業"])]
    flagged, warns = op.structure_flags(lines)
    assert 1 in flagged and any("tidak lengkap" in w for w in warns)
    assert {0, 2} <= flagged and any("tidak berurutan" in w for w in warns)


class _FakeRec:
    def __init__(self, name, answers):
        self.name, self.answers = name, answers

    def recognize(self, crop):
        return self.answers.pop(0), 0.99


def _crosscheck(primary: str, medium: str, tess: str, monkeypatch):
    import numpy as np
    monkeypatch.setattr(op, "tesseract_line", lambda *a, **k: tess)
    ln = op.OcrLine(primary, [0, 0, 50, 20], 0.95)
    out = op.crosscheck(np.full((40, 80, 3), 255, np.uint8), [ln], {0}, _FakeRec("pp-ocrv6-medium", [medium]),
                        "tesseract", "jpn")
    return ln, out


def test_crosscheck_majority_kana_brackets_and_conflict(monkeypatch):
    ln, c = _crosscheck("2. 压迫", "2. 圧迫", "2. 圧迫", monkeypatch)
    assert ln.text == "2. 圧迫" and ln.status == "corrected" and c[0]["resolution"] == "majority"
    assert c[0]["alternatives"] == {"pp-ocrv6-medium": "2. 圧迫", "tesseract": "2. 圧迫"}
    # Tesseract sepakat dengan utama tapi salah kana kecil: medium yang menentukan ukuran kana
    ln, c = _crosscheck("2.きようふん", "2. きょうふん", "2.きようふん", monkeypatch)
    assert ln.text == "2. きょうふん" and c[0]["resolution"] == "kana_size_by:pp-ocrv6-medium"
    ln, c = _crosscheck("踏まえて、41]から45]の中", "踏まえて、41から45の中", "踏まえて、[ 41 ]から[ 45 ]の中", monkeypatch)
    assert ln.text == "踏まえて、[ 41 ]から[ 45 ]の中" and c[0]["resolution"] == "brackets_by:tesseract"
    ln, c = _crosscheck("試合に勝った", "試合に勝てた", "試合に滕った", monkeypatch)
    assert ln.text == "試合に勝った" and ln.status == "conflict"
    assert c[0]["resolution"] == "needs_review" and c[0]["chosen"] is None and len(c[0]["alternatives"]) == 2
    ln, c = _crosscheck("試合に勝った", "試合に勝った", "試合に滕った", monkeypatch)
    assert ln.status == "agreed" and c == []


def test_compose_reading_order_and_underline_offsets():
    lines = [op.OcrLine("2.きょうふん", [300, 100, 400, 120], 0.99), op.OcrLine("1.こうふん", [100, 101, 200, 121], 0.99),
             op.OcrLine("[1]観客は興奮した。", [80, 50, 400, 70], 0.98,
                        chars=[[80 + 20 * k, 50, 98 + 20 * k, 70] for k in range(11)])]
    flags = [[False] * 7, [False] * 6, [False] * 6 + [True, True] + [False] * 3]
    text, spans = op.compose(lines, flags, 3, "scan_line_geometry", 0.5)
    assert text == "[1]観客は<u>興奮</u>した。\n1.こうふん 2.きょうふん"
    from app.services import underline as ul
    plain = ul.plain(text)
    sp = spans[0]
    assert plain[sp["char_start"]:sp["char_end"]] == "興奮" and sp["page"] == 3
    assert sp["bbox"] == [100.0, 25.0, 119.0, 35.0] and sp["confidence"] > 0.9 and sp["method"] == "scan_line_geometry"
    # ★ di atas garis rumpang bukan kata bergaris bawah
    t2, s2 = op.compose([op.OcrLine("★", [0, 0, 10, 10], 0.99)], [[True]], 1, "m", 1.0)
    assert t2 == "★" and s2 == []


def test_preprocessing_estimates_skew_and_keeps_clean_page():
    import numpy as np
    from PIL import Image
    if _font() is None:
        pytest.skip("font Jepang tidak terpasang")
    lines = ["次の文章を読んで、後の問いに対する答えとして最もよいものを選びなさい。"] * 8
    straight = np.array(Image.open(io.BytesIO(_scan_png(lines))).convert("L"))
    tilted = np.array(Image.open(io.BytesIO(_scan_png(lines, angle=2.0))).convert("L"))
    assert abs(op.estimate_skew(straight)) < 0.3
    assert abs(abs(op.estimate_skew(tilted)) - 2.0) < 0.4
    assert op.candidate_variants(straight) == []  # halaman bersih tidak diubah sama sekali
    assert op.candidate_variants(tilted)[0][0].startswith("deskew")


def test_compact_detail_caps_size_but_keeps_conflicts():
    detail = {"route": "scan", "lines": [{"text": "あ" * 500, "bbox": [0, 0, 1, 1]}] * 2000,
              "conflicts": [{"line": 1, "resolution": "needs_review"}], "underlines": [{"text": "興奮"}],
              "secret_field": "x"}
    d = ocr_dispatch.compact_detail(detail, max_bytes=50_000)
    assert d["conflicts"] and d["underlines"] and d["lines_truncated"] and "secret_field" not in d
    import json
    assert len(json.dumps(d, ensure_ascii=False)) <= 50_000


# ------------------------------------------------------------------ callback + manifest

def test_worker_page_detail_is_stored_and_needs_review_blocks_ready(client, worker, db):
    job, _ = _start_scan_job(client)
    jid = job["id"]
    client.post(f"{DOCS}/{jid}/start", json={"run": 1, "worker_id": "awan-1"}, headers=H)
    detail = {"route": "scan", "status": "needs_review", "engine": "pp-ocrv6-small+xcheck",
              "lines": [{"text": "1. 彼は", "bbox": [1, 2, 3, 4], "score": 0.97, "source": "pp-ocrv6-small",
                         "status": "conflict", "alternatives": {"tesseract": "1. 彼ほ"}}],
              "conflicts": [{"line": 0, "bbox": [1, 2, 3, 4], "primary": "1. 彼は", "alternatives": {"tesseract": "1. 彼ほ"},
                             "chosen": None, "resolution": "needs_review", "diff": [["replace", "は", "ほ"]]}],
              "underlines": [{"text": "忙しい", "page": 1, "char_start": 10, "char_end": 13, "bbox": [1, 2, 3, 4],
                              "method": "scan_line_geometry", "confidence": 0.95}],
              "preprocessing": ["deskew(+1.20)"], "warnings": []}
    bad = client.post(f"{DOCS}/{jid}/page", headers=H, json={"run": 1, "index": 0, "text": SAMPLE, "status": "ok"})
    assert bad.status_code == 422  # status di luar daftar ditolak
    r = client.post(f"{DOCS}/{jid}/page", headers=H, json={
        "run": 1, "index": 0, "text": SAMPLE, "confidence": 0.97, "engine": "pp-ocrv6-small+xcheck",
        "detail": detail, "status": "needs_review"})
    assert r.status_code == 200, r.text
    row = db.get(ExtractionJob, uuid.UUID(jid))
    db.refresh(row)
    u = row.pages[0]
    assert u["ocr_status"] == "needs_review" and u["ocr_detail"]["conflicts"][0]["resolution"] == "needs_review"
    assert u["underline"]["count"] == 1 and u["ocr_detail"]["preprocessing"] == ["deskew(+1.20)"]
    m = js.page_manifest(row.pages, 1)
    assert m["pages"][0]["status"] == "needs_review" and m["pages"][0]["unresolved_conflicts"] == 1
    assert m["blocking_pages"] == [1] and m["complete"] is False
    # admin meninjau dan meng-acknowledge halaman -> tidak memblokir lagi
    assert js.page_manifest(row.pages, 1, [1])["complete"] is True


def test_old_worker_payload_without_detail_still_works(client, worker, db):
    job, _ = _start_scan_job(client)
    jid = job["id"]
    client.post(f"{DOCS}/{jid}/start", json={"run": 1}, headers=H)
    r = client.post(f"{DOCS}/{jid}/page", headers=H, json={"run": 1, "index": 0, "text": SAMPLE, "confidence": 0.9,
                                                           "engine": "tesseract-5.5.0 jpn+eng"})
    assert r.status_code == 200
    row = db.get(ExtractionJob, uuid.UUID(jid))
    db.refresh(row)
    assert "ocr_detail" not in row.pages[0] and js.page_manifest(row.pages, 1)["pages"][0]["status"] == "extracted"


# ------------------------------------------------------------------ model asli

@real_models
def test_real_ppocrv6_reads_scan_page_with_underline_and_provenance():
    lines = ["問題1 ＿＿の言葉の読み方として最もよいものを一つ選びなさい。", "[1]決勝の素晴らしい試合に観客は興奮した。",
             "1.こうふん 2.きょうふん 3.きょうぶん 4.こうぶん"]
    pdf = _pdf(image=_scan_png(lines, underline="興奮"))
    cfg = op.PipelineConfig(model_dir=Path(MODEL_DIR), download=False, crosscheck_size=None, tesseract_cmd="tesseract")
    route = pr.route_document(pdf)[0].to_dict()
    r = op.process_page(pdf, "application/pdf", 1, route, cfg)
    from app.services import underline as ul
    plain = ul.plain(r.text)
    assert r.route == "scan" and r.engine.startswith("pp-ocrv6-small")
    assert "決勝の素晴らしい試合に観客は興奮した" in plain.replace(" ", "")
    assert [u["text"] for u in r.underlines] == ["興奮"]
    u = r.underlines[0]
    assert plain[u["char_start"]:u["char_end"]] == "興奮" and u["page"] == 1 and len(u["bbox"]) == 4
    assert r.status in ("extracted", "needs_review") and r.lines and all("bbox" in ln for ln in r.lines)


@real_models
def test_real_pipeline_mixed_page_merges_text_layer_and_ocr_without_duplicates():
    text = ["問題1 次の文の（　　）に入れるのに最もよいものを、一つ選びなさい。"]
    img = _scan_png(["問題5 次の文章を読んで、後の問いに答えなさい。"], size=60)
    pdf = _pdf(digital=text, image=img, image_rect=(40, 300, 560, 700))
    cfg = op.PipelineConfig(model_dir=Path(MODEL_DIR), download=False, crosscheck_size=None, tesseract_cmd=None)
    route = pr.route_document(pdf)[0].to_dict()
    r = op.process_page(pdf, "application/pdf", 1, route, cfg)
    flat = r.text.replace(" ", "")
    assert r.route == "mixed" and r.engine.startswith("text_layer+pp-ocrv6")
    assert flat.count("問題1次の文の") == 1 and "問題5次の文章を読んで" in flat
    assert flat.index("問題1") < flat.index("問題5")  # urutan baca mengikuti koordinat


def test_admin_page_ocr_review_and_page_image(client, worker, db):
    job, png = _start_scan_job(client)
    jid = job["id"]
    client.post(f"{DOCS}/{jid}/start", json={"run": 1}, headers=H)
    detail = {"route": "image", "lines": [{"text": "1. 彼は", "bbox": [10, 20, 90, 40], "score": 0.9,
                                           "source": "pp-ocrv6-small", "status": "ok"}],
              "conflicts": [], "underlines": [], "preprocessing": [], "warnings": ["contoh"]}
    client.post(f"{DOCS}/{jid}/page", headers=H, json={"run": 1, "index": 0, "text": SAMPLE, "confidence": 0.9,
                                                        "engine": "pp-ocrv6-small", "detail": detail,
                                                        "status": "extracted"})
    r = client.get(f"{API}/jobs/{jid}/pages/1/ocr")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["engine"] == "pp-ocrv6-small" and body["lines"][0]["bbox"] == [10, 20, 90, 40]
    assert body["warnings"] == ["contoh"] and body["coord_unit"] == "px" and "問題1" in body["text"]
    assert client.get(f"{API}/jobs/{jid}/pages/9/ocr").status_code == 404


@real_models
def test_real_engine_still_detects_after_line_recognition():
    """Regresi: RapidOCR menyimpan use_det=False dari recognize() ke panggilan berikutnya, sehingga page() halaman
    berikutnya gagal ('TextRecOutput' has no attribute 'boxes') dan diam-diam jatuh ke Tesseract."""
    import numpy as np
    from PIL import Image
    import io
    eng = op.get_engine("small", Path(MODEL_DIR), download=False)
    img = np.array(Image.open(io.BytesIO(_scan_png(["決勝の試合に観客は興奮した。"]))).convert("RGB"))
    first = eng.page(img)
    crop = img[: img.shape[0] // 3]
    eng.recognize(crop)
    second = eng.page(img)
    assert first and second and len(second) == len(first)


def test_chinese_watermark_in_margin_is_furniture_not_content():
    top = op.OcrLine(text="小程序：日语轻松考", bbox=[10, 10, 300, 40], score=0.99)
    mid = op.OcrLine(text="日语の文章", bbox=[10, 1500, 300, 1540], score=0.99)
    jp_top = op.OcrLine(text="問題1 次の文の", bbox=[10, 10, 300, 40], score=0.99)
    assert op.is_furniture(top, 3500) is True
    assert op.is_furniture(mid, 3500) is False      # di tengah halaman: tetap konflik, wajib ditinjau
    assert op.is_furniture(jp_top, 3500) is False   # teks Jepang biasa di atas halaman bukan watermark


def test_vertical_block_is_read_right_to_left_top_to_bottom():
    L = op.OcrLine
    # tiga kolom tegak (kanan ke kiri: あいう / えおか / きくけ), kolom tengah terpecah jadi dua potongan
    lines = [
        L(text="きくけ", bbox=[100, 100, 114, 160], score=0.99),
        L(text="えお", bbox=[120, 100, 134, 140], score=0.99),
        L(text="か", bbox=[120, 145, 134, 160], score=0.95),
        L(text="あいう", bbox=[140, 100, 154, 160], score=0.99),
        L(text="問題1 次の文章を読んで", bbox=[20, 20, 400, 40], score=0.99),
    ]
    out, flags, n = op.merge_vertical(lines, [[] for _ in lines])
    assert n == 1
    texts = [ln.text for ln in out]
    assert "あいうえおかきくけ" in texts and "問題1 次の文章を読んで" in texts
    merged = next(ln for ln in out if ln.text == "あいうえおかきくけ")
    assert flags[out.index(merged)] == [False] * 9   # garis bawah samping tidak ditebak


def test_horizontal_page_is_not_treated_as_vertical():
    L = op.OcrLine
    lines = [L(text=f"横書きの行{k}", bbox=[20, 20 + 30 * k, 400, 44 + 30 * k], score=0.99) for k in range(5)]
    out, _, n = op.merge_vertical(lines, [[] for _ in lines])
    assert n == 0 and [ln.text for ln in out] == [ln.text for ln in lines]


@real_models
def test_vertical_block_reread_reads_columns_as_lines():
    """縦書き: model recognisi dilatih mendatar, jadi tiap kolom dipotong per huruf dan dibaca ulang mendatar."""
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont
    cols = ["今日は朝から雨が", "降っていたので、", "私は家で本を読み", "ながら過ごした。"]
    size = 40
    font = ImageFont.truetype(_font(), size)
    img = Image.new("L", (900, 700), 255)
    d = ImageDraw.Draw(img)
    for c, col in enumerate(cols):          # kolom pertama paling kanan
        x = 700 - c * int(size * 1.6)
        for k, ch in enumerate(col):
            d.text((x, 100 + k * int(size * 1.15)), ch, font=font, fill=0)
    gray = np.array(img)
    eng = op.get_engine("small", Path(MODEL_DIR))
    bbox = [700 - 3 * int(size * 1.6) - 2, 98, 700 + size + 2, 100 + 8 * int(size * 1.15) + 4]
    got = op.reread_vertical(gray, bbox, eng)
    assert got == op.norm("".join(cols))
