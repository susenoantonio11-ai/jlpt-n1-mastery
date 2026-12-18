"""Routing per halaman untuk PDF campuran: digital, scan, campuran (mixed), atau kosong. Tanpa AI, tanpa API eksternal.

Setiap halaman PDF diperiksa dengan PyMuPDF sebelum ekstraksi:
- text layer asli (jumlah huruf Jepang, apakah teksnya valid atau hasil font rusak/CID tanpa ToUnicode);
- gambar yang ditempel di halaman (posisi dan luas);
- area gambar yang belum diwakili text layer.

Keputusan:
- ``digital``: text layer valid menutup isi halaman. Teks diambil apa adanya (tanpa OCR ulang) lengkap dengan
  bounding box per baris dan per huruf.
- ``scan``: tidak ada text layer valid dan halaman berisi gambar. Seluruh halaman di-OCR.
- ``mixed``: ada text layer valid sekaligus gambar besar yang tidak tertutup teks. Text layer diambil, dan OCR
  hanya dijalankan pada area gambar itu (crop), lalu hasilnya digabung berdasarkan koordinat.
- ``blank``: tidak ada teks maupun gambar yang berarti (halaman kosong/pemisah).

Modul ini murni (tanpa konfigurasi/DB) supaya bisa dipakai backend (membuat manifest) dan AI Worker (ekstraksi).
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import asdict, dataclass, field

JP = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]")
MIN_JP_CHARS = 15            # sama dengan document_reader.MIN_JP_CHARS_TEXT_PAGE
MIN_IMAGE_AREA = 0.04        # gambar < 4% luas halaman (logo, ikon, nomor halaman) diabaikan
MIN_TEXT_IMAGE_AREA = 0.10   # gambar >= 10% halaman dianggap mungkin berisi teks
COVER_OVERLAP = 0.5          # gambar dianggap sudah terwakili bila >= 50% luasnya tertutup span teks


@dataclass
class Region:
    """Area halaman dalam satuan point PDF (72 per inci): x0, y0, x1, y1."""
    x0: float
    y0: float
    x1: float
    y1: float

    @property
    def area(self) -> float:
        return max(0.0, self.x1 - self.x0) * max(0.0, self.y1 - self.y0)

    def overlap(self, o: "Region") -> float:
        w = min(self.x1, o.x1) - max(self.x0, o.x0)
        h = min(self.y1, o.y1) - max(self.y0, o.y0)
        return w * h if w > 0 and h > 0 else 0.0

    def as_list(self) -> list[float]:
        return [round(self.x0, 1), round(self.y0, 1), round(self.x1, 1), round(self.y1, 1)]


@dataclass
class PageRoute:
    page: int
    route: str                       # digital | scan | mixed | blank
    width: float
    height: float
    text_chars: int = 0              # huruf Jepang di text layer
    text_valid: bool = False
    image_coverage: float = 0.0      # proporsi halaman yang ditutup gambar
    ocr_regions: list[list[float]] = field(default_factory=list)  # area yang perlu OCR (mixed), point PDF
    reason: str = ""

    def to_dict(self) -> dict:
        return asdict(self)


def text_is_valid(text: str) -> bool:
    """Text layer dianggap rusak bila didominasi karakter pengganti/PUA/kontrol (font CID tanpa ToUnicode)
    atau huruf Latin acak padahal halaman berisi soal Jepang."""
    chars = [c for c in text if not c.isspace()]
    if not chars:
        return False
    bad = sum(1 for c in chars if c == "\ufffd" or unicodedata.category(c) in ("Co", "Cc", "Cs"))
    if bad / len(chars) > 0.05:
        return False
    return len(JP.findall(text)) >= MIN_JP_CHARS


def _open(data: bytes):
    import pymupdf
    return pymupdf.open(stream=data, filetype="pdf")


def page_count(data: bytes) -> int:
    with _open(data) as doc:
        return doc.page_count


def route_page(page) -> PageRoute:
    """Tentukan jalur ekstraksi satu halaman PyMuPDF."""
    rect = page.rect
    area = max(1.0, rect.width * rect.height)
    text = page.get_text("text") or ""
    valid = text_is_valid(text)
    jp = len(JP.findall(text))
    spans: list[Region] = []
    if valid:
        for b in page.get_text("dict").get("blocks", []):
            for ln in b.get("lines", []):
                for sp in ln.get("spans", []):
                    if sp.get("text", "").strip():
                        spans.append(Region(*sp["bbox"]))
    images: list[Region] = []
    for info in page.get_image_info():
        r = Region(*info["bbox"])
        r = Region(max(r.x0, rect.x0), max(r.y0, rect.y0), min(r.x1, rect.x1), min(r.y1, rect.y1))
        if r.area / area >= MIN_IMAGE_AREA:
            images.append(r)
    coverage = min(1.0, sum(r.area for r in images) / area)
    out = PageRoute(page=page.number + 1, route="blank", width=rect.width, height=rect.height,
                    text_chars=jp, text_valid=valid, image_coverage=round(coverage, 3))
    if not valid:
        if images:
            out.route, out.reason = "scan", "tidak ada text layer valid, halaman berupa gambar"
            out.ocr_regions = [Region(rect.x0, rect.y0, rect.x1, rect.y1).as_list()]
        elif text.strip():
            out.route, out.reason = "scan", "text layer rusak atau terlalu sedikit, dibaca ulang dengan OCR"
            out.ocr_regions = [Region(rect.x0, rect.y0, rect.x1, rect.y1).as_list()]
        else:
            out.reason = "halaman kosong (tanpa teks dan gambar)"
        return out
    uncovered = []
    for r in images:
        if r.area / area < MIN_TEXT_IMAGE_AREA:
            continue
        covered = sum(r.overlap(s) for s in spans)
        if covered / max(1.0, r.area) < COVER_OVERLAP:
            uncovered.append(r)
    if uncovered:
        out.route, out.reason = "mixed", f"text layer + {len(uncovered)} area gambar yang belum terwakili teks"
        out.ocr_regions = [r.as_list() for r in uncovered]
    else:
        out.route, out.reason = "digital", "text layer valid"
    return out


def route_document(data: bytes, max_pages: int | None = None) -> list[PageRoute]:
    """Manifest routing untuk seluruh halaman PDF (jumlah halaman sebenarnya, tanpa ada yang dilewati)."""
    out = []
    with _open(data) as doc:
        n = doc.page_count if max_pages is None else min(doc.page_count, max_pages)
        for i in range(n):
            try:
                out.append(route_page(doc[i]))
            except Exception as e:  # noqa: BLE001 - satu halaman rusak tetap dicatat, tidak dilewati diam-diam
                out.append(PageRoute(page=i + 1, route="scan", width=0, height=0,
                                     reason=f"halaman tidak bisa dianalisis ({type(e).__name__}), dibaca dengan OCR"))
    return out


# ------------------------------------------------------------------ text layer digital

@dataclass
class TextLine:
    text: str
    bbox: list[float]                 # point PDF
    chars: list[list[float]] = field(default_factory=list)  # bbox per huruf non-spasi, point PDF
    source: str = "text_layer"
    score: float = 1.0


def text_layer_lines(page, clip=None) -> list[TextLine]:
    """Baris text layer berurutan baca (atas ke bawah, kiri ke kanan) dengan bbox per huruf."""
    raw = page.get_text("rawdict", clip=clip, sort=True)
    lines: list[TextLine] = []
    for b in raw.get("blocks", []):
        for ln in b.get("lines", []):
            if ln.get("dir", (1, 0))[0] < 0.5:
                # teks vertikal/miring: tetap diambil, urutan huruf mengikuti text layer
                pass
            chars, text = [], ""
            for sp in ln.get("spans", []):
                for ch in sp.get("chars", []):
                    c = ch.get("c", "")
                    text += c
                    if c.strip():
                        chars.append([round(v, 1) for v in ch["bbox"]])
            if text.strip():
                lines.append(TextLine(text=text.rstrip(), bbox=[round(v, 1) for v in ln["bbox"]], chars=chars))
    return lines
