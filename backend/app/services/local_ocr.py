"""OCR lokal (Tesseract + paket bahasa Jepang) untuk PDF scan dan gambar. Tanpa API AI eksternal, tanpa token.

Di produksi (AI_WORKER_URL terisi) OCR dijalankan AI Worker di VPS Awan lewat antrean Redis/Celery yang sudah
ada (app.worker.remote.tasks.ocr_document). Backend hanya menyimpan status job dan hasil per halaman di
PostgreSQL. Tanpa worker (development/test) fungsi yang sama dijalankan backend di latar belakang.

Fungsi inti di modul ini murni (tanpa konfigurasi backend/DB) supaya bisa dipakai worker maupun backend.
"""
from __future__ import annotations

import functools
import io
import re
import shlex
import subprocess
import threading
from dataclasses import asdict, dataclass

from app.services import choukai_pdf as cp

LOW_CONFIDENCE = cp.LOW_CONFIDENCE
PDF_MIME = "application/pdf"
SETUP_HINT = ("Pasang paket tesseract-ocr dan tesseract-ocr-jpn di image AI Worker (backend/Dockerfile.worker) "
              "lalu deploy ulang.")


class LocalOcrError(RuntimeError):
    """OCR lokal gagal. fatal=True berarti masalah instalasi (semua halaman pasti gagal)."""

    def __init__(self, message: str, fatal: bool = False):
        super().__init__(message)
        self.fatal = fatal


@dataclass
class OcrStatus:
    available: bool
    engine: str | None          # mis. "tesseract-5.3.0 jpn+eng"
    languages: str | None       # bahasa yang benar-benar dipakai
    message: str | None         # pesan yang bisa ditindaklanjuti bila tidak tersedia

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass
class OcrPage:
    page: int
    text: str
    confidence: float | None
    chars: int
    underlined: int = 0               # jumlah bagian bergaris bawah yang ditemukan (markup <u>)
    underline_ambiguous: bool = False  # ada garis yang tidak bisa dipastikan (bingkai/tabel/sebagian huruf)


@functools.lru_cache(maxsize=4)
def detect(cmd: str | None, wanted: str = "jpn+eng") -> OcrStatus:
    """Cek engine OCR sekali per proses: terpasang atau tidak, versi, dan paket bahasa."""
    if not cmd:
        return OcrStatus(False, None, None, "OCR lokal dimatikan di konfigurasi (OCR_TESSERACT_CMD kosong).")
    base = shlex.split(cmd)
    try:
        ver = subprocess.run(base + ["--version"], capture_output=True, timeout=15, check=False)
        langs = subprocess.run(base + ["--list-langs"], capture_output=True, timeout=15, check=False)
    except (FileNotFoundError, PermissionError, subprocess.TimeoutExpired):
        return OcrStatus(False, None, None, "OCR lokal (Tesseract) belum terpasang. " + SETUP_HINT)
    out = (ver.stdout or ver.stderr).decode("utf-8", "replace").split()
    version = out[1] if len(out) > 1 and out[0].lower() == "tesseract" else "unknown"
    have = {ln.strip() for ln in langs.stdout.decode("utf-8", "replace").splitlines()[1:] if ln.strip()}
    if "jpn" not in have:
        return OcrStatus(False, f"tesseract-{version}", None,
                         "Paket bahasa Jepang OCR (tesseract-ocr-jpn) belum terpasang. " + SETUP_HINT)
    use = [x for x in (wanted or "jpn").split("+") if x.strip() and x in have]
    if "jpn" not in use:
        use.insert(0, "jpn")
    lang = "+".join(use)
    return OcrStatus(True, f"tesseract-{version} {lang}", lang, None)


def page_count(data: bytes, mime: str) -> int:
    if mime != PDF_MIME:
        return 1
    import pypdfium2 as pdfium
    try:
        return len(pdfium.PdfDocument(data))
    except Exception as e:  # noqa: BLE001
        raise LocalOcrError("PDF tidak bisa dibuka untuk OCR") from e


def _render_pdf_page(data: bytes, page_no: int) -> tuple[bytes, float]:
    import pypdfium2 as pdfium
    try:
        doc = pdfium.PdfDocument(data)
    except Exception as e:  # noqa: BLE001 - pdfium tidak punya kelas error dasar yang stabil
        raise LocalOcrError("PDF tidak bisa dibuka untuk OCR") from e
    if not 1 <= page_no <= len(doc):
        raise LocalOcrError(f"Halaman {page_no} tidak ada di PDF")
    scale = cp.OCR_DPI / 72
    buf = io.BytesIO()
    doc[page_no - 1].render(scale=scale).to_pil().convert("L").save(buf, format="PNG")
    return buf.getvalue(), scale


def _prepare_image(data: bytes) -> tuple[bytes, float]:
    """Gambar (JPG/PNG): grayscale, perbesar foto kecil supaya huruf kanji cukup tinggi untuk dibaca."""
    from PIL import Image, ImageOps
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img).convert("L")
    except Exception as e:  # noqa: BLE001
        raise LocalOcrError("Gambar tidak bisa dibuka untuk OCR") from e
    scale = 1.0
    if img.width < 1600:
        scale = 1600 / img.width
        img = img.resize((1600, int(img.height * scale)), Image.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue(), scale


def run_ocr(data: bytes, mime: str, page_no: int, cmd: str, lang: str, timeout: int) -> OcrPage:
    """OCR satu halaman PDF (dirender 300 DPI) atau satu gambar. Teks per baris + rata-rata confidence."""
    png, scale = _render_pdf_page(data, page_no) if mime == PDF_MIME else _prepare_image(data)
    try:
        lines, glyphs = cp.ocr_png(png, page_no, scale, cmd, lang=lang, timeout=timeout)
    except cp.OcrUnavailable as e:
        msg = str(e)
        if "batas waktu" in msg:
            msg = f"OCR halaman {page_no} melebihi batas waktu {timeout} detik"
        raise LocalOcrError(msg, fatal="belum terpasang" in msg) from e
    confs = [g.conf for g in glyphs if g.conf is not None]
    texts, underlined, ambiguous = _underline_lines(png, scale, lines, glyphs)
    text = "\n".join(t for t in texts if t.strip())
    return OcrPage(page_no, text, (sum(confs) / len(confs)) if confs else None, len(glyphs),
                   underlined=underlined, underline_ambiguous=ambiguous)


def _underline_lines(png: bytes, scale: float, lines: list, glyphs: list) -> tuple[list[str], int, bool]:
    """Teks per baris dengan markup <u>…</u> untuk huruf bergaris bawah (garis horizontal di bawah huruf pada
    gambar halaman). Glyph dari ocr_png berurutan sama dengan huruf non-spasi tiap baris. Bila deteksi gagal karena
    apa pun, teks OCR dikembalikan apa adanya (garis bawah tidak pernah ditebak)."""
    from app.services import underline as ul
    plain = [ln.text for ln in lines]
    try:
        from PIL import Image
        img = Image.open(io.BytesIO(png)).convert("L")
        out, k, count, ambiguous = [], 0, 0, False
        for ln in lines:
            chars = list(ln.text)
            n = sum(1 for c in chars if c.strip())
            gs = glyphs[k:k + n]
            k += n
            if len(gs) != n or "".join(g.c for g in gs) != "".join(c for c in chars if c.strip()):
                return plain, 0, False
            marks = ul.detect_line(img, [ul.Box(g.x * scale, g.y * scale, g.h * scale, (g.w * scale) or None) for g in gs])
            ambiguous = ambiguous or marks.ambiguous
            flags, it = [], iter(marks.flags)
            for c in chars:
                flags.append(next(it) if c.strip() else (bool(flags) and flags[-1]))
            # spasi di ujung run tidak ikut ditandai
            for i, c in enumerate(chars):
                if not c.strip() and flags[i] and not (i + 1 < len(chars) and flags[i + 1]):
                    flags[i] = False
            count += sum(1 for i, f in enumerate(flags) if f and (i == 0 or not flags[i - 1]))
            out.append(ul.wrap(chars, flags))
        return out, count, ambiguous
    except Exception:  # noqa: BLE001 - deteksi garis bawah tidak boleh menggagalkan OCR
        return plain, 0, False


# ------------------------------------------------------------------ normalisasi teks OCR

_JP = "\u3040-\u30ff\u3400-\u9fff\uff01-\uff60、。「」『』（）・ー"
_JP_GAP = re.compile(rf"(?<=[{_JP}])[ \t]+(?=[{_JP}])")
_BLANK = re.compile(r"[\(（][\s　。.・]*[\)）]")
_LEAD = re.compile(r"^([\(（]?(?:[1-6]|[①-⑥])[\)）\.．、]?)(?=[^\s　\d\.．\-ー－])")
_CIRCLED_GLUED = re.compile(r"(?<=\S)([②-⑥])")
_CIRCLED = "①②③④⑤⑥"
_MISREAD_CIRCLE = re.compile(r"^[@©®Ⓒ○〇◎][\s　]*")
_TAG_GAP = re.compile(rf"(?<=[{_JP}])[ \t]*(</?u>)[ \t]*(?=[{_JP}])")


def _split_glued_options(line: str) -> str:
    """"1 はんそう2 ばんそう3 はんそ 4ばんそ" -> "1 はんそう 2 ばんそう 3 はんそ 4 ばんそ". Hanya bila penanda 2, 3 (dan
    4..6) muncul berurutan, tidak menempel ke angka lain, dan tiap pilihan pendek (daftar pilihan, bukan kalimat)."""
    marks, pos = [], 1
    for nxt in range(2, 7):
        m = re.compile(rf"(?<![0-9]){nxt}(?![0-9])").search(line, pos)
        if not m:
            break
        marks.append(m)
        pos = m.end()
    if len(marks) < 2:
        return line
    cuts = [0] + [m.start() for m in marks] + [len(line)]
    parts = [line[a:b] for a, b in zip(cuts, cuts[1:])]
    if any(len(p.strip()) > 16 or len(p.strip()) < 2 for p in parts):
        return line
    out = []
    for p in parts:
        p = p.strip()
        out.append(re.sub(r"^([1-6])[ 　]*", r"\1 ", p))
    return " ".join(out)


def normalize_ocr_text(text: str) -> str:
    """Rapikan keluaran Tesseract Jepang supaya detektor soal berbasis pola bisa membacanya, tanpa mengubah isi:
    - hapus spasi palsu di antara huruf Jepang (Tesseract memisah kata per karakter);
    - kurung kosong rumpang soal yang terbaca "(。)" / "( )" menjadi "（　　）";
    - beri spasi setelah penanda nomor/pilihan di awal baris ("1.彼は" -> "1. 彼は");
    - pisahkan pilihan yang menempel dalam satu baris ("3.ものの4.どころか" -> "3. ものの 4. どころか"),
      hanya bila nomornya berurutan dari 1 sehingga angka di dalam kalimat tidak ikut terpecah."""
    out = []
    circled = 0  # nomor ①..⑥ terakhir di awal baris sebelumnya (0 = bukan daftar pilihan bulat)
    for raw in text.splitlines():
        line = _BLANK.sub("（　　）", raw.strip())
        line = _TAG_GAP.sub(r"\1", line)
        line = _JP_GAP.sub("", line)
        # Tesseract sering membaca ②/③ sebagai "@"/"©" di daftar pilihan per baris: pulihkan dari urutannya
        if circled and circled < 6 and _MISREAD_CIRCLE.match(line):
            line = _CIRCLED[circled] + _MISREAD_CIRCLE.sub("", line, count=1)
        m = re.match(r"^([①-⑥])", line)
        circled = (_CIRCLED.index(m.group(1)) + 1) if m else 0
        line = _LEAD.sub(r"\1 ", line)
        if re.match(r"^[\(（]?1[\)）\.．、]", line):
            pos, nxt = 0, 2
            while nxt <= 6:
                m = re.compile(rf"(?<![0-9]){nxt}[\.．、)）](?![0-9])").search(line, pos)
                if not m:
                    break
                a, b = m.start(), m.end()
                line = line[:a].rstrip() + " " + line[a:b] + " " + line[b:].lstrip()
                pos = a + (b - a) + 2
                nxt += 1
        elif re.match(r"^[\(（]?1[ 　]", line) and "。" not in line:
            line = _split_glued_options(line)
        elif line.startswith("①"):
            line = _CIRCLED_GLUED.sub(r" \1 ", line)
        out.append(re.sub(r"[ ]{2,}", " ", line).strip())
    return "\n".join(out)


# ------------------------------------------------------------------ backend (tanpa worker: dev/test)

_sem_lock = threading.Lock()
_sem: threading.BoundedSemaphore | None = None


def _semaphore(n: int) -> threading.BoundedSemaphore:
    global _sem
    with _sem_lock:
        if _sem is None:
            _sem = threading.BoundedSemaphore(max(1, n))
        return _sem


def status() -> OcrStatus:
    from app.core.config import get_settings
    s = get_settings()
    return detect(s.ocr_tesseract_cmd, s.ocr_languages)


def ocr_page(data: bytes, mime: str, page_no: int) -> OcrPage:
    """OCR di proses backend (hanya bila AI Worker tidak dikonfigurasi). Paralelisme dibatasi semaphore."""
    from app.core.config import get_settings
    s = get_settings()
    st = status()
    if not st.available:
        raise LocalOcrError(st.message or "OCR lokal tidak tersedia", fatal=True)
    with _semaphore(s.ocr_max_concurrency):
        return run_ocr(data, mime, page_no, s.ocr_tesseract_cmd or "tesseract", st.languages or "jpn",
                       s.ocr_page_timeout_seconds)
