"""Ekstraksi file soal Choukai (PDF): halaman soal Listening dan tabel kunci 聴解.

Alur (tanpa AI, tanpa mengarang isi):
1. Baca text layer tiap halaman (pdfium, posisi per karakter).
2. Halaman tanpa text layer (hasil scan) dirender lalu di-OCR Jepang (Tesseract, posisi per kata + confidence).
3. Klasifikasi halaman: soal Listening, kunci jawaban, atau lainnya (kosakata/tata bahasa/membaca dilewati).
4. Halaman Listening diurai berurutan: 問題N -> instruksi -> N番 -> pilihan 1..4 (teks deskriptif bila ada).
5. Halaman kunci diurai berdasarkan KOORDINAT sel tabel: hanya tabel di bawah judul 聴解/听解. Setiap angka jawaban
   dipasangkan ke label (n) terdekat di baris header di atasnya, lalu ke label 問題N di kiri baris itu. Dua angka di
   bawah satu label (mis. 問題5 (3) = 1|4) menjadi sub-soal 質問1 dan 質問2. Tidak pernah menggeser kunci ke soal lain.

Semua hasil menyimpan halaman sumber, kotak koordinat (point PDF, origin kiri atas), dan confidence.
"""
from __future__ import annotations

import io
import re
import shlex
import subprocess
import unicodedata
from dataclasses import asdict, dataclass, field

OCR_DPI = 300
LOW_CONFIDENCE = 0.80          # teks OCR di bawah ini wajib ditinjau


class OcrUnavailable(RuntimeError):
    pass


class PdfReadError(ValueError):
    pass


# ------------------------------------------------------------------------------------------------ primitives

@dataclass
class Glyph:
    c: str
    x: float          # pusat karakter, point PDF dari kiri
    y: float          # pusat karakter, point PDF dari atas
    h: float          # tinggi karakter
    conf: float = 1.0
    w: float = 0.0    # lebar karakter (OCR: lebar kata / jumlah huruf), 0 = tidak diketahui


@dataclass
class Line:
    page: int
    text: str
    bbox: tuple[float, float, float, float]
    conf: float = 1.0


@dataclass
class PageInfo:
    page: int
    method: str                     # text_layer | ocr | none
    kind: str = "other"             # listening | answer_key | other
    chars: int = 0
    confidence: float | None = None
    lines: list[Line] = field(default_factory=list)
    glyphs: list[Glyph] = field(default_factory=list)

    def summary(self) -> dict:
        return {"page": self.page, "method": self.method, "kind": self.kind, "chars": self.chars,
                "confidence": None if self.confidence is None else round(self.confidence, 3)}


def norm(s: str) -> str:
    return unicodedata.normalize("NFKC", s)


def _lines_from_glyphs(page: int, glyphs: list[Glyph]) -> list[Line]:
    rows: list[list[Glyph]] = []
    for g in sorted(glyphs, key=lambda g: (g.y, g.x)):
        if rows and abs(rows[-1][0].y - g.y) <= max(rows[-1][0].h, g.h) * 0.5:
            rows[-1].append(g)
        else:
            rows.append([g])
    out = []
    for r in rows:
        r.sort(key=lambda g: g.x)
        text, prev = "", None
        for g in r:
            if prev is not None and g.x - prev.x > max(g.h, prev.h) * 1.6:
                text += " "
            text += g.c
            prev = g
        h = max(g.h for g in r)
        out.append(Line(page, text, (r[0].x - h / 2, r[0].y - h / 2, r[-1].x + h / 2, r[0].y + h / 2),
                        sum(g.conf for g in r) / len(r)))
    return out


# --------------------------------------------------------------------------------------------- reading pages

def read_pages(data: bytes, first: int = 1, last: int | None = None, ocr_cmd: str | None = "tesseract",
               progress=None) -> list[PageInfo]:
    import pypdfium2 as pdfium
    try:
        doc = pdfium.PdfDocument(data)
    except Exception as e:      # pdfium melempar PdfiumError tanpa kelas dasar yang stabil
        raise PdfReadError("File PDF tidak bisa dibaca") from e
    n = len(doc)
    last = min(last or n, n)
    first = max(1, first)
    pages: list[PageInfo] = []
    for no in range(first, last + 1):
        page = doc[no - 1]
        height = page.get_height()
        tp = page.get_textpage()
        glyphs = []
        for i in range(tp.count_chars()):
            c = tp.get_text_range(i, 1)
            if not c.strip():
                continue
            l, b, r, t = tp.get_charbox(i)
            glyphs.append(Glyph(c, (l + r) / 2, height - (b + t) / 2, max(t - b, 1.0)))
        if len(glyphs) >= 20:
            info = PageInfo(no, "text_layer", chars=len(glyphs), confidence=1.0, glyphs=glyphs)
            info.lines = _lines_from_glyphs(no, glyphs)
        elif ocr_cmd:
            if progress:
                progress(f"OCR halaman {no}")
            png = io.BytesIO()
            scale = OCR_DPI / 72
            page.render(scale=scale).to_pil().convert("L").save(png, format="PNG")
            lines, glyphs = ocr_png(png.getvalue(), no, scale, ocr_cmd)
            confs = [g.conf for g in glyphs]
            info = PageInfo(no, "ocr", chars=len(glyphs), confidence=(sum(confs) / len(confs)) if confs else None,
                            lines=lines, glyphs=glyphs)
        else:
            info = PageInfo(no, "none")
        info.kind = classify(info)
        pages.append(info)
    return pages


def page_count(data: bytes) -> int:
    import pypdfium2 as pdfium
    try:
        return len(pdfium.PdfDocument(data))
    except Exception as e:
        raise PdfReadError("File PDF tidak bisa dibaca") from e


def render_png(data: bytes, page_no: int, width: int = 900) -> bytes:
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(data)
    if not 1 <= page_no <= len(doc):
        raise PdfReadError("Halaman tidak ada")
    page = doc[page_no - 1]
    buf = io.BytesIO()
    page.render(scale=width / page.get_width()).to_pil().convert("RGB").save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def ocr_png(png: bytes, page_no: int, scale: float, cmd: str, lang: str = "jpn",
            timeout: int = 180) -> tuple[list[Line], list[Glyph]]:
    """Tesseract (default bahasa jpn) dalam mode TSV: posisi dan confidence per kata."""
    args = shlex.split(cmd) + ["stdin", "stdout", "-l", lang, "--psm", "6", "tsv"]
    try:
        res = subprocess.run(args, input=png, capture_output=True, timeout=timeout, check=False)
    except (FileNotFoundError, PermissionError) as e:
        raise OcrUnavailable("OCR Jepang (Tesseract) belum terpasang di server") from e
    except subprocess.TimeoutExpired as e:
        raise OcrUnavailable("OCR melebihi batas waktu") from e
    if res.returncode != 0:
        msg = res.stderr.decode("utf-8", "replace")
        if "jpn" in msg and ("Failed loading" in msg or "Error opening data" in msg):
            raise OcrUnavailable("Data bahasa Jepang Tesseract (jpn) belum terpasang di server")
        raise OcrUnavailable("OCR gagal dijalankan")
    words: dict[tuple, list] = {}
    for row in res.stdout.decode("utf-8", "replace").splitlines()[1:]:
        p = row.split("\t")
        if len(p) < 12 or p[0] != "5" or not p[11].strip():
            continue
        key = (int(p[2]), int(p[3]), int(p[4]))
        left, top, w, h, conf = (float(v) for v in p[6:11])
        words.setdefault(key, []).append((left / scale, top / scale, w / scale, h / scale,
                                          max(conf, 0.0) / 100, p[11].strip()))
    lines, glyphs = [], []
    for key in sorted(words, key=lambda k: min(w[1] for w in words[k])):
        ws = sorted(words[key], key=lambda w: w[0])
        text = ""
        for i, (x, y, w, h, conf, t) in enumerate(ws):
            if i and x - (ws[i - 1][0] + ws[i - 1][2]) > h * 1.2:   # celah kata OCR Jepang bukan spasi
                text += " "
            text += t
            step = w / max(len(t), 1)
            for j, ch in enumerate(t):
                glyphs.append(Glyph(ch, x + step * (j + 0.5), y + h / 2, h, conf, step))
        x0, y0 = min(w[0] for w in ws), min(w[1] for w in ws)
        x1, y1 = max(w[0] + w[2] for w in ws), max(w[1] + w[3] for w in ws)
        lines.append(Line(page_no, text, (x0, y0, x1, y1), sum(w[4] for w in ws) / len(ws)))
    return lines, glyphs


# ------------------------------------------------------------------------------------------- classification

_LISTEN_HEAD = re.compile(r"(聴解|听解|聽解)")
_KEY_WORDS = re.compile(r"(答案|解答|正答|答え|こたえ|ANSWER|Answer)")
_MONDAI = re.compile(r"^\s*[問间門问間]\s*題\s*(\d{1,2})(?!\d)\s*(.*)$")
_LISTEN_HINT = re.compile(r"(聞いて|聞く|話を|せんたくし|質問)")


def classify(p: PageInfo) -> str:
    text = norm("\n".join(l.text for l in p.lines))
    if not text.strip():
        return "other"
    parens = len(re.findall(r"\(\s*\d{1,2}\s*\)", text))
    if _KEY_WORDS.search(text) and parens >= 6:
        return "answer_key"
    if parens >= 12 and _LISTEN_HEAD.search(text) and not _LISTEN_HINT.search(text):
        return "answer_key"
    if _LISTEN_HEAD.search(text) or (re.search(r"\d\s*番", text) and _LISTEN_HINT.search(text)):
        return "listening"
    return "other"


# -------------------------------------------------------------------------------------- listening questions

@dataclass
class OptionOut:
    position: int
    text: str
    confidence: float


@dataclass
class ItemOut:
    mondai: int
    number: int
    sub: int = 0
    instruction: str = ""
    prompt: str = ""
    options: list[OptionOut] = field(default_factory=list)
    option_count: int | None = None
    form_type: str = "number"
    page: int | None = None
    bbox: list[float] | None = None
    confidence: float = 1.0


@dataclass
class MondaiOut:
    mondai: int
    instruction: str = ""
    option_count: int | None = None
    page: int | None = None
    confidence: float = 1.0
    listed_numbers: list[int] = field(default_factory=list)


@dataclass
class ListeningOut:
    mondai: list[MondaiOut] = field(default_factory=list)
    items: list[ItemOut] = field(default_factory=list)


_Q_MARK = re.compile(r"^\s*(\d{1,2})\s*番\s*$")
_Q_MULTI = re.compile(r"^\s*(\d{1,2})\s*番(?:\s*[、,]\s*(\d{1,2})\s*番)+\s*$")
_SUB = re.compile(r"^\s*質\s*問\s*(\d)\s*$")
_OPT = re.compile(r"^\s*([1-6])\s*[.．]?\s*(?![\d番.．])(\S.*)$")
_INLINE_OPTS = re.compile(r"(\d)\s*[.．]\s*(.+?)(?=\s+\d\s*[.．]|$)")
_CJK_GAP = re.compile(r"(?<=[^\x00-\x7F])\s+(?=[^\x00-\x7F])")   # celah kata OCR di tengah teks Jepang
_SKIP = re.compile(r"^\s*(?:[-ー—―─]+\s*メ\s*モ\s*[-ー—―─]+|\d+\s*/\s*\d+|\(\s*\d+\s*分\s*\)|聴解|听解)\s*$")
_RANGE = re.compile(r"\(?\s*1\s*\)?\s*[.．]?\s*から\s*\(?\s*([2-6])[^の]{0,4}の\s*中")   # toleran salah baca "(4)"


def option_count_from(text: str) -> int | None:
    m = _RANGE.search(norm(text))
    return int(m.group(1)) if m else None


def parse_listening(lines: list[Line]) -> ListeningOut:
    out = ListeningOut()
    mondai: MondaiOut | None = None
    item: ItemOut | None = None
    pending_numbers: list[int] = []   # "1 番、2 番" lalu instruksi bersama
    shared = ""                        # instruksi tingkat soal (mis. Mondai 5 3番)
    confs: list[float] = []

    def close_item():
        nonlocal item
        if item is not None:
            if item.options:
                item.form_type = "descriptive"
                item.option_count = len(item.options)
            out.items.append(item)
        item = None

    for ln in lines:
        text = _CJK_GAP.sub("", norm(ln.text)).strip()
        if not text or _SKIP.match(text):
            continue
        m = _MONDAI.match(text)
        if m and int(m.group(1)) <= 9 and (mondai is None or int(m.group(1)) != mondai.mondai):
            close_item()
            pending_numbers, shared = [], ""
            mondai = MondaiOut(int(m.group(1)), instruction=f"問題{m.group(1)}{m.group(2)}".strip(), page=ln.page,
                               confidence=ln.conf)
            out.mondai.append(mondai)
            continue
        if mondai is None:
            continue
        mm = _Q_MULTI.match(text)
        if mm:
            close_item()
            pending_numbers = [int(x) for x in re.findall(r"(\d{1,2})\s*番", text)]
            mondai.listed_numbers += pending_numbers
            shared = ""
            continue
        mq = _Q_MARK.match(text)
        if mq:
            close_item()
            pending_numbers, shared = [], ""
            n = int(mq.group(1))
            mondai.listed_numbers.append(n)
            item = ItemOut(mondai.mondai, n, page=ln.page, bbox=list(ln.bbox), confidence=ln.conf)
            continue
        ms = _SUB.match(text)
        if ms and item is not None:
            sub = int(ms.group(1))
            if item.sub == 0 and not item.options:       # 質問1 pertama: soal induk menjadi sub-soal 1
                shared = item.prompt
                item.prompt, item.sub, item.instruction = "", sub, shared
            else:                                         # 質問2 dst.: sub-soal baru, instruksi bersama
                base = item
                close_item()
                item = ItemOut(base.mondai, base.number, sub, instruction=shared, page=ln.page,
                               bbox=list(ln.bbox), confidence=ln.conf)
            continue
        if item is not None:
            inline = _INLINE_OPTS.findall(text)
            if len(inline) >= 2 and [int(n) for n, _ in inline] == list(
                    range(len(item.options) + 1, len(item.options) + 1 + len(inline))):
                for n, t in inline:
                    item.options.append(OptionOut(int(n), t.strip(), ln.conf))
                continue
            mo = _OPT.match(text)
            if mo:
                n, t = int(mo.group(1)), mo.group(2).strip()
                if n == len(item.options) + 1 and not re.match(r"^番", t):
                    item.options.append(OptionOut(n, t, ln.conf))
                    continue
            if item.options:          # baris lanjutan pilihan terakhir
                item.options[-1].text += text
                item.options[-1].confidence = min(item.options[-1].confidence, ln.conf)
            else:
                item.prompt = (item.prompt + "\n" + text).strip()
                item.confidence = min(item.confidence, ln.conf)
            continue
        if pending_numbers:
            shared = (shared + text) if shared else text
            for n in pending_numbers:
                exist = next((i for i in out.items if i.mondai == mondai.mondai and i.number == n), None)
                if exist is None:
                    exist = ItemOut(mondai.mondai, n, page=ln.page, bbox=list(ln.bbox), confidence=ln.conf)
                    out.items.append(exist)
                exist.instruction = shared
                exist.option_count = option_count_from(shared)
                exist.confidence = min(exist.confidence, ln.conf)
            continue
        mondai.instruction += text
        mondai.confidence = min(mondai.confidence, ln.conf)
    close_item()
    for md in out.mondai:
        md.option_count = option_count_from(md.instruction) or max(
            (len(i.options) for i in out.items if i.mondai == md.mondai), default=0) or None
        confs.append(md.confidence)
    for it in out.items:
        if it.prompt and it.sub and not it.instruction:
            it.instruction = it.prompt
            it.prompt = ""
        if it.option_count is None:
            it.option_count = next((m.option_count for m in out.mondai if m.mondai == it.mondai), None)
        if it.options:
            it.confidence = min([it.confidence] + [o.confidence for o in it.options])
    return out


# ------------------------------------------------------------------------------------------- answer key table

@dataclass
class KeyOut:
    mondai: int
    number: int
    sub: int
    answer: int
    page: int
    bbox: list[float]
    confidence: float


@dataclass
class KeyTableOut:
    page: int | None = None
    keys: list[KeyOut] = field(default_factory=list)
    anomalies: list[dict] = field(default_factory=list)


_OTHER_HEAD = re.compile(r"(読解|阅读|語彙|词汇|文法|语法|言語知識)")


def _rows(glyphs: list[Glyph]) -> list[list[Glyph]]:
    rows: list[list[Glyph]] = []
    for g in sorted(glyphs, key=lambda g: (g.y, g.x)):
        if rows and abs(rows[-1][0].y - g.y) <= max(rows[-1][0].h, g.h) * 0.45:
            rows[-1].append(g)
        else:
            rows.append([g])
    for r in rows:
        r.sort(key=lambda g: g.x)
    return rows


def parse_key_table(page: PageInfo) -> KeyTableOut:
    """Tabel kunci 聴解 berdasarkan posisi sel (bukan teks yang diratakan)."""
    out = KeyTableOut(page=page.page)
    rows = _rows([Glyph(norm(g.c), g.x, g.y, g.h, g.conf) for g in page.glyphs])
    texts = ["".join(g.c for g in r) for r in rows]
    start = next((i for i, t in enumerate(texts) if _LISTEN_HEAD.search(t) and len(t) <= 8), None)
    if start is None:
        out.anomalies.append({"code": "key_listening_table_missing", "message": "Tabel 聴解 tidak ditemukan"})
        return out
    end = next((i for i in range(start + 1, len(rows)) if _OTHER_HEAD.search(texts[i]) and len(texts[i]) <= 8),
               len(rows))
    region = rows[start + 1:end]

    labels: list[tuple[int, float, float]] = []        # (mondai, x, y)
    headers: list[list[tuple[int, float, float]]] = []  # per baris: (n, x, y)
    answers: list[list[Glyph]] = []
    for r in region:
        hdr: list[tuple[int, float, float]] = []
        i = 0
        while i < len(r):
            g = r[i]
            if g.c in "问問間门" and i + 1 < len(r) and r[i + 1].c in "题題":
                j, num = i + 2, ""
                while j < len(r) and r[j].c.isdigit():
                    num += r[j].c
                    j += 1
                if num:
                    labels.append((int(num), g.x, g.y))
                i = j
                continue
            if g.c == "(":
                j, num = i + 1, ""
                while j < len(r) and r[j].c != ")" and (r[j].c.isdigit()):
                    num += r[j].c
                    j += 1
                if j < len(r) and r[j].c == ")" and num:
                    hdr.append((int(num), (g.x + r[j].x) / 2, g.y))
                    i = j + 1
                    continue
            i += 1
        if hdr:
            headers.append(hdr)
        elif all(g.c.isdigit() for g in r):
            answers.append(r)

    for arow in answers:
        above = [h for h in headers if h[0][2] < arow[0].y]
        if not above:
            continue
        hrow = max(above, key=lambda h: h[0][2])
        buckets: dict[int, list[Glyph]] = {}
        for g in arow:
            idx = min(range(len(hrow)), key=lambda k: abs(hrow[k][1] - g.x))
            buckets.setdefault(idx, []).append(g)
        for idx, (num, hx, hy) in enumerate(hrow):
            gs = sorted(buckets.get(idx, []), key=lambda g: g.x)
            cand = [lb for lb in labels if lb[1] < hx and hy - 4 * arow[0].h <= lb[2] <= arow[0].y + 4 * arow[0].h]
            if not cand:
                out.anomalies.append({"code": "key_mondai_unknown", "message": f"Label 問題 untuk ({num}) tidak ada"})
                continue
            mondai = max(cand, key=lambda lb: lb[1])[0]
            if not gs:
                out.anomalies.append({"code": "key_cell_empty", "mondai": mondai, "question": num,
                                      "message": f"Kunci 問題{mondai} ({num}) kosong di tabel"})
                continue
            for k, g in enumerate(gs, start=1):
                out.keys.append(KeyOut(mondai, num, k if len(gs) > 1 else 0, int(g.c), page.page,
                                       [round(g.x - g.h / 2, 1), round(g.y - g.h / 2, 1), round(g.x + g.h / 2, 1),
                                        round(g.y + g.h / 2, 1)], g.conf))
    seen: dict[tuple, int] = {}
    for k in out.keys:
        seen[(k.mondai, k.number, k.sub)] = seen.get((k.mondai, k.number, k.sub), 0) + 1
    for (m, n, s), c in seen.items():
        if c > 1:
            out.anomalies.append({"code": "key_duplicate", "mondai": m, "question": n,
                                  "message": f"Kunci 問題{m} ({n}) muncul {c} kali"})
    return out


# -------------------------------------------------------------------------------------------------- facade

@dataclass
class PdfResult:
    pages: list[dict]
    listening: ListeningOut
    key: KeyTableOut | None
    anomalies: list[dict]

    def to_json(self) -> dict:
        return {"pages": self.pages, "mondai": [asdict(m) for m in self.listening.mondai],
                "items": [asdict(i) for i in self.listening.items],
                "keys": [asdict(k) for k in (self.key.keys if self.key else [])],
                "key_page": self.key.page if self.key else None, "anomalies": self.anomalies}


def extract(data: bytes, first: int = 1, last: int | None = None, listening_only: bool = True,
            ocr_cmd: str | None = "tesseract", progress=None) -> PdfResult:
    pages = read_pages(data, first, last, ocr_cmd, progress)
    if progress:
        progress("Klasifikasi halaman")
    listen_lines = [ln for p in pages if p.kind == "listening" for ln in p.lines]
    if not listening_only:
        listen_lines = [ln for p in pages if p.kind != "answer_key" for ln in p.lines]
    if progress:
        progress("Mengurai soal dan pilihan")
    listening = parse_listening(listen_lines)
    if progress:
        progress("Mengurai tabel kunci 聴解")
    key = None
    anomalies: list[dict] = []
    for p in pages:
        if p.kind == "answer_key":
            k = parse_key_table(p)
            if k.keys or key is None:
                key = k
            if k.keys:
                break
    if key is not None:
        anomalies += key.anomalies
    else:
        anomalies.append({"code": "key_page_missing", "message": "Halaman kunci jawaban tidak ditemukan"})
    if not listening.mondai:
        anomalies.append({"code": "listening_missing", "message": "Halaman soal Listening (聴解) tidak ditemukan"})
    low = [p.page for p in pages if p.method == "ocr" and (p.confidence or 0) < LOW_CONFIDENCE]
    if low:
        anomalies.append({"code": "ocr_low_confidence", "message": f"Confidence OCR rendah di halaman {low}"})
    return PdfResult([p.summary() for p in pages], listening, key, anomalies)
