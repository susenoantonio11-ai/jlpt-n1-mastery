"""Membaca isi dokumen menjadi unit-unit kerja (halaman/potongan) untuk pipeline ekstraksi.

- PDF: teks per halaman via pypdf. Halaman dengan teks Jepang terlalu sedikit dianggap hasil scan
  dan dikirim ke AI vision (OCR) per halaman.
- DOCX/PPTX/TXT: teks (paragraf, tabel, slide) dipotong per ~6.000 karakter di batas paragraf.
- DOC (Word 97-2003): ekstraksi teks kasar dari stream UTF-16. Hasilnya perkiraan, disarankan konversi ke DOCX.
- JPG/PNG: satu unit vision.
"""
import io
import re
from dataclasses import asdict, dataclass

JP = re.compile(r"[぀-ヿ㐀-鿿]")
CHUNK_CHARS = 6000
MIN_JP_CHARS_TEXT_PAGE = 15

MIME_BY_EXT = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "doc": "application/msword",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "txt": "text/plain",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
}
ALLOWED_EXT = tuple(MIME_BY_EXT)


class DocumentReadError(ValueError):
    pass


@dataclass
class Unit:
    index: int
    kind: str  # "text" | "scan"
    pages: list[int]
    text: str = ""
    status: str = "pending"  # pending | done | failed | skipped
    error: str | None = None
    questions: int = 0
    method: str | None = None  # text_layer | ai_vision | rule

    def to_dict(self) -> dict:
        return asdict(self)


def ext_of(filename: str) -> str:
    return filename.rsplit(".", 1)[-1].lower() if "." in filename else ""


def sniff_mime(data: bytes, filename: str) -> str:
    """Tentukan MIME dari isi file (magic bytes), bukan dari klaim browser."""
    ext = ext_of(filename)
    if data.startswith(b"%PDF-"):
        return MIME_BY_EXT["pdf"]
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return MIME_BY_EXT["png"]
    if data.startswith(b"\xff\xd8\xff"):
        return MIME_BY_EXT["jpg"]
    if data.startswith(b"PK\x03\x04"):
        if ext in ("docx", "pptx"):
            return MIME_BY_EXT[ext]
        raise DocumentReadError("File ZIP tidak dikenali sebagai DOCX/PPTX")
    if data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"):
        if ext == "doc":
            return MIME_BY_EXT["doc"]
        raise DocumentReadError("Format Office lama hanya didukung untuk .doc")
    if ext == "txt":
        decode_text(data)  # validasi bisa didecode
        return MIME_BY_EXT["txt"]
    raise DocumentReadError("Format file tidak didukung. Gunakan PDF, DOCX, DOC, PPTX, TXT, JPG, atau PNG.")


def decode_text(data: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16", "cp932", "euc_jp"):
        try:
            text = data.decode(enc)
        except (UnicodeDecodeError, UnicodeError):
            continue
        if enc == "utf-16" and not JP.search(text):
            continue
        return text.replace("\r\n", "\n").replace("\r", "\n")
    raise DocumentReadError("Encoding teks tidak dikenali (gunakan UTF-8 atau Shift-JIS)")


def _chunk(paragraphs: list[tuple[int, str]], start_index: int = 0) -> list[Unit]:
    """Gabungkan paragraf (page, text) menjadi potongan <= CHUNK_CHARS dengan penanda halaman."""
    units: list[Unit] = []
    buf: list[str] = []
    pages: list[int] = []
    size = 0
    last_page = None

    def flush():
        nonlocal buf, pages, size, last_page
        if buf and "".join(buf).strip():
            units.append(Unit(index=start_index + len(units), kind="text", pages=sorted(set(pages)),
                              text="\n".join(buf).strip(), method="text_layer"))
        buf, pages, size, last_page = [], [], 0, None

    for page, text in paragraphs:
        if not text.strip():
            continue
        if size + len(text) > CHUNK_CHARS and buf:
            flush()
        if page != last_page:
            buf.append(f"[[HALAMAN {page}]]")
            last_page = page
        # Paragraf sangat panjang dipecah paksa
        while len(text) > CHUNK_CHARS:
            buf.append(text[:CHUNK_CHARS])
            pages.append(page)
            flush()
            buf.append(f"[[HALAMAN {page}]]")
            last_page = page
            text = text[CHUNK_CHARS:]
        buf.append(text)
        pages.append(page)
        size += len(text)
    flush()
    return units


def read_units(data: bytes, mime: str, max_pages: int, force_scan: bool = False) -> tuple[list[Unit], int | None, list[str]]:
    """Kembalikan (units, page_count, warnings). force_scan: setiap halaman PDF dibaca AI sebagai gambar."""
    warnings: list[str] = []
    if mime == MIME_BY_EXT["pdf"]:
        from pypdf import PdfReader
        from pypdf.errors import PdfReadError
        try:
            reader = PdfReader(io.BytesIO(data))
            if reader.is_encrypted:
                try:
                    reader.decrypt("")
                except Exception as e:  # noqa: BLE001
                    raise DocumentReadError("PDF terkunci password") from e
            n = len(reader.pages)
        except PdfReadError as e:
            raise DocumentReadError(f"PDF rusak atau tidak bisa dibaca: {e}") from e
        if n > max_pages:
            warnings.append(f"Dokumen {n} halaman. Hanya {max_pages} halaman pertama yang diproses.")
        units: list[Unit] = []
        text_paras: list[tuple[int, str]] = []
        for i in range(min(n, max_pages)):
            try:
                t = reader.pages[i].extract_text() or ""
            except Exception:  # noqa: BLE001 - satu halaman rusak tidak boleh menggagalkan semua
                t = ""
            if not force_scan and len(JP.findall(t)) >= MIN_JP_CHARS_TEXT_PAGE:
                text_paras.append((i + 1, t))
            else:
                # Flush teks sebelumnya agar urutan unit tetap mengikuti urutan halaman
                if text_paras:
                    units += _chunk(text_paras, len(units))
                    text_paras = []
                units.append(Unit(index=len(units), kind="scan", pages=[i + 1], method="ai_vision"))
        if text_paras:
            units += _chunk(text_paras, len(units))
        return units, n, warnings

    if mime in (MIME_BY_EXT["jpg"], MIME_BY_EXT["png"]):
        return [Unit(index=0, kind="scan", pages=[1], method="ai_vision")], 1, warnings

    if mime == MIME_BY_EXT["docx"]:
        import docx
        try:
            d = docx.Document(io.BytesIO(data))
        except Exception as e:  # noqa: BLE001
            raise DocumentReadError("DOCX rusak atau tidak bisa dibaca") from e
        paras: list[tuple[int, str]] = []
        # Urutan asli body: paragraf dan tabel
        for block in d.element.body.iterchildren():
            tag = block.tag.rsplit("}", 1)[-1]
            if tag == "p":
                paras.append((1, "".join(t.text or "" for t in block.iter() if t.tag.endswith("}t"))))
            elif tag == "tbl":
                for row in block.iter():
                    if row.tag.endswith("}tr"):
                        cells = []
                        for cell in row.iter():
                            if cell.tag.endswith("}tc"):
                                cells.append("".join(t.text or "" for t in cell.iter() if t.tag.endswith("}t")).strip())
                        paras.append((1, "　".join(c for c in cells if c)))
        units = _chunk(paras)
        return units, None, warnings

    if mime == MIME_BY_EXT["pptx"]:
        from pptx import Presentation
        try:
            prs = Presentation(io.BytesIO(data))
        except Exception as e:  # noqa: BLE001
            raise DocumentReadError("PPTX rusak atau tidak bisa dibaca") from e
        paras = []
        for n, slide in enumerate(prs.slides, start=1):
            if n > max_pages:
                warnings.append(f"Hanya {max_pages} slide pertama yang diproses.")
                break
            for shape in slide.shapes:
                if shape.has_text_frame:
                    for p in shape.text_frame.paragraphs:
                        paras.append((n, "".join(r.text for r in p.runs)))
                if getattr(shape, "has_table", False) and shape.has_table:
                    for row in shape.table.rows:
                        paras.append((n, "　".join(c.text.strip() for c in row.cells if c.text.strip())))
        return _chunk(paras), len(prs.slides), warnings

    if mime == MIME_BY_EXT["txt"]:
        text = decode_text(data)
        return _chunk([(1, p) for p in text.split("\n")]), None, warnings

    if mime == MIME_BY_EXT["doc"]:
        text = _doc_text(data)
        if len(JP.findall(text)) < 10:
            raise DocumentReadError("Teks dari file .doc tidak terbaca. Simpan ulang sebagai DOCX atau PDF lalu upload lagi.")
        warnings.append("File .doc (Word lama) dibaca dengan metode perkiraan. Bila hasil aneh, simpan ulang sebagai DOCX.")
        return _chunk([(1, p) for p in text.split("\n")]), None, warnings

    raise DocumentReadError("Format file tidak didukung")


def _doc_text(data: bytes) -> str:
    """Ekstraksi kasar Word 97-2003: teks Jepang di .doc umumnya tersimpan sebagai UTF-16LE.
    Ambil rangkaian karakter UTF-16 yang dapat dicetak dan cukup panjang."""
    out = []
    run: list[str] = []
    for i in range(0, len(data) - 1, 2):
        cp = data[i] | (data[i + 1] << 8)
        ch = chr(cp)
        if cp in (0x0D, 0x0B):
            ch = "\n"
        if ch == "\n" or (ch.isprintable() and (cp >= 0x3000 or 0x20 <= cp < 0x7F or 0xFF00 <= cp <= 0xFFEF)):
            run.append(ch)
        else:
            if len(run) >= 4:
                out.append("".join(run))
            run = []
    if len(run) >= 4:
        out.append("".join(run))
    text = "\n".join(out)
    # Buang baris yang tidak mengandung karakter Jepang maupun angka (sisa metadata biner)
    lines = [ln for ln in text.split("\n") if JP.search(ln) or re.match(r"^\s*[0-9０-９①-⑥]", ln)]
    return "\n".join(lines)


def page_pdf_bytes(data: bytes, page_number: int) -> bytes:
    """Satu halaman PDF sebagai PDF baru (untuk dikirim ke AI vision)."""
    from pypdf import PdfReader, PdfWriter
    reader = PdfReader(io.BytesIO(data))
    writer = PdfWriter()
    writer.add_page(reader.pages[page_number - 1])
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()
