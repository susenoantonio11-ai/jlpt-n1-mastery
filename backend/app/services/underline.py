"""Deteksi garis bawah (下線) pada halaman soal JLPT, tanpa AI dan tanpa API eksternal.

Soal 漢字読み/表記 dan 読解 (下線部) menandai kata yang diuji dengan garis bawah. OCR (Tesseract) maupun text layer
PDF tidak menyimpan garis itu sebagai teks, sehingga tanpa modul ini kata target hilang dan soal tidak bisa dijawab.

Cara kerja (sama untuk scan dan PDF digital):
1. Halaman dirender ke gambar grayscale (scan: gambar OCR 300 DPI; PDF digital: render pdfium).
2. Untuk setiap baris teks diambil pita tepat di bawah huruf. Di pita itu dicari garis horizontal gelap yang
   tipis dan lebih panjang dari satu huruf. Goresan bawah kanji (mis. 皿, 土) tidak lolos karena tidak lebih lebar
   dari hurufnya sendiri dan tidak menyambung ke huruf sebelah.
3. Huruf yang tertutup garis minimal 50% lebarnya ditandai bergaris bawah. Garis yang membentang melewati seluruh
   baris jauh ke kiri dan kanan dianggap garis tabel/bingkai, bukan garis bawah, dan dicatat sebagai ambigu.
4. Teks diberi markup semantik `<u>…</u>`. Detektor soal mengubahnya menjadi target_text + underlined_spans.

Modul ini murni (hanya Pillow) supaya bisa dipakai backend dan AI Worker.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

U_OPEN, U_CLOSE = "<u>", "</u>"
_TAG = re.compile(r"</?u>")
METHOD_SCAN = "scan_line_geometry"
METHOD_PDF = "pdf_vector_geometry"


@dataclass
class Box:
    """Kotak satu huruf dalam piksel gambar: pusat x, pusat y, tinggi, lebar (None = sama dengan tinggi)."""
    x: float
    y: float
    h: float
    w: float | None = None

    @property
    def half(self) -> float:
        return (self.w if self.w else self.h) / 2


@dataclass
class LineMarks:
    flags: list[bool]           # per huruf: bergaris bawah
    ambiguous: bool = False     # ada garis di bawah baris yang tidak bisa dipastikan (bingkai/tabel/sebagian huruf)


def _dark_runs(row: bytes, threshold: int, min_len: int) -> list[tuple[int, int]]:
    runs, start = [], -1
    for i, v in enumerate(row):
        if v < threshold:
            if start < 0:
                start = i
        elif start >= 0:
            if i - start >= min_len:
                runs.append((start, i))
            start = -1
    if start >= 0 and len(row) - start >= min_len:
        runs.append((start, len(row)))
    return runs


def detect_line(img, boxes: list[Box], threshold: int = 140) -> LineMarks:
    """Tandai huruf satu baris yang bergaris bawah. img = PIL Image mode "L" (koordinat piksel sama dengan boxes)."""
    if not boxes:
        return LineMarks([])
    hs = sorted(b.h for b in boxes)
    h = hs[len(hs) // 2]
    if h < 6:
        return LineMarks([False] * len(boxes))
    x0 = max(0, int(min(b.x - b.half for b in boxes) - 2 * h))
    x1 = min(img.width, int(max(b.x + b.half for b in boxes) + 2 * h))
    yc = sorted(b.y for b in boxes)[len(boxes) // 2]
    y0 = max(0, int(yc + 0.36 * h))
    y1 = min(img.height, int(yc + 1.0 * h))
    if x1 - x0 < 4 or y1 - y0 < 2:
        return LineMarks([False] * len(boxes))
    band = img.crop((x0, y0, x1, y1))
    width = band.width
    data = band.tobytes()
    min_len = max(4, int(1.05 * h))
    # segmen: (xa, xb, tebal) dari run horizontal yang bertumpuk di baris piksel berurutan
    segs: list[list[int]] = []
    open_segs: list[list[int]] = []
    for r in range(band.height):
        row = data[r * width:(r + 1) * width]
        runs = _dark_runs(row, threshold, min_len)
        nxt = []
        for a, b in runs:
            hit = next((s for s in open_segs if a < s[1] and b > s[0]), None)
            if hit is not None:
                hit[0], hit[1], hit[2] = min(hit[0], a), max(hit[1], b), hit[2] + 1
                nxt.append(hit)
            else:
                s = [a, b, 1]
                segs.append(s)
                nxt.append(s)
        open_segs = nxt
    max_thick = max(2, int(0.2 * h))
    lines = [(a + x0, b + x0) for a, b, t in segs if t <= max_thick]
    flags = [False] * len(boxes)
    if not lines:
        return LineMarks(flags)
    text_x0 = min(b.x - b.half for b in boxes)
    text_x1 = max(b.x + b.half for b in boxes)
    ambiguous = False
    for a, b in lines:
        # Garis yang menutup seluruh baris dan menjulur jauh ke kiri dan kanan = garis tabel/bingkai
        if a <= text_x0 - 1.5 * h and b >= text_x1 + 1.5 * h:
            ambiguous = True
            continue
        for i, bx in enumerate(boxes):
            if bx.h < 0.4 * h:
                continue  # "huruf" sangat pipih = garis itu sendiri yang terbaca OCR (mis. ＿＿ jadi "1"/"一")
            gx0, gx1 = bx.x - bx.half, bx.x + bx.half
            cover = max(0.0, min(b, gx1) - max(a, gx0)) / max(gx1 - gx0, 1.0)
            if cover >= 0.5:
                flags[i] = True
            elif cover >= 0.25:
                ambiguous = True
    return LineMarks(flags, ambiguous)


def wrap(chars: list[str], flags: list[bool]) -> str:
    """Gabungkan huruf satu baris, bagian bergaris bawah dibungkus <u>…</u>. Spasi di dalam run ikut dibungkus."""
    out, inside = [], False
    for c, f in zip(chars, flags, strict=True):
        if f and not inside:
            out.append(U_OPEN)
            inside = True
        elif not f and inside and c.strip():
            out.append(U_CLOSE)
            inside = False
        out.append(c)
    if inside:
        out.append(U_CLOSE)
    s = "".join(out)
    return re.sub(r"(\s+)</u>", r"</u>\1", s)


def strip(text: str) -> tuple[str, list[tuple[int, int, str]]]:
    """Hapus markup <u>, kembalikan (teks polos, [(awal, akhir, teks)]) dengan offset pada teks polos."""
    plain, spans, pos, start = [], [], 0, None
    i = 0
    for m in _TAG.finditer(text):
        seg = text[i:m.start()]
        plain.append(seg)
        pos += len(seg)
        if m.group() == U_OPEN:
            start = pos
        elif start is not None:
            spans.append((start, pos))
            start = None
        i = m.end()
    plain.append(text[i:])
    out = "".join(plain)
    return out, [(a, b, out[a:b]) for a, b in spans if b > a and out[a:b].strip()]


def plain(text: str | None) -> str | None:
    return None if text is None else _TAG.sub("", text)


def has_markup(text: str | None) -> bool:
    return bool(text) and U_OPEN in text


def tagged_index(tagged: str, plain_index: int) -> int:
    """Posisi di teks bermarkup yang sesuai posisi plain_index di teks polosnya."""
    p = 0
    i = 0
    while i < len(tagged):
        m = _TAG.match(tagged, i)
        if m:
            i = m.end()
            continue
        if p == plain_index:
            return i
        p += 1
        i += 1
    return len(tagged)


# ------------------------------------------------------------------ PDF digital (text layer)

def pdf_underlined_strings(data: bytes, page_no: int, max_chars: int = 6000) -> tuple[list[str], bool]:
    """Kata bergaris bawah di satu halaman PDF digital: posisi huruf dari text layer pdfium, garis dari render halaman
    (garis vektor maupun dekorasi teks sama-sama terlihat di gambar). Return (daftar teks, ada_ambigu)."""
    import pypdfium2 as pdfium
    doc = pdfium.PdfDocument(data)
    page = doc[page_no - 1]
    scale = 150 / 72
    img = page.render(scale=scale).to_pil().convert("L")
    height = page.get_height()
    tp = page.get_textpage()
    glyphs: list[tuple[str, Box]] = []
    for i in range(min(tp.count_chars(), max_chars)):
        c = tp.get_text_range(i, 1)
        if not c.strip():
            continue
        left, bottom, right, top = tp.get_charbox(i)
        hh = max(top - bottom, right - left, 1.0) * scale
        glyphs.append((c, Box((left + right) / 2 * scale, (height - (bottom + top) / 2) * scale, hh)))
    rows: list[list[tuple[str, Box]]] = []
    for g in sorted(glyphs, key=lambda g: (g[1].y, g[1].x)):
        if rows and abs(rows[-1][0][1].y - g[1].y) <= max(rows[-1][0][1].h, g[1].h) * 0.5:
            rows[-1].append(g)
        else:
            rows.append([g])
    found: list[str] = []
    ambiguous = False
    for r in rows:
        r.sort(key=lambda g: g[1].x)
        marks = detect_line(img, [b for _, b in r])
        ambiguous = ambiguous or marks.ambiguous
        cur = ""
        for (c, _), f in zip(r, marks.flags, strict=True):
            if f:
                cur += c
            elif cur:
                found.append(cur)
                cur = ""
        if cur:
            found.append(cur)
    return found, ambiguous


def mark_text(text: str, strings: list[str]) -> tuple[str, list[str]]:
    """Bungkus kemunculan teks bergaris bawah (hasil pdf_underlined_strings) di teks halaman dengan <u>…</u>.
    Hanya kemunculan tunggal yang dibungkus. Teks yang muncul lebih dari sekali tidak ditebak: dikembalikan
    sebagai ambigu supaya ditinjau admin."""
    ambiguous: list[str] = []
    for s in dict.fromkeys(x for x in strings if x.strip()):
        n = text.count(s)
        if n == 1:
            text = text.replace(s, f"{U_OPEN}{s}{U_CLOSE}", 1)
        elif n > 1:
            ambiguous.append(s)
    return text, ambiguous
