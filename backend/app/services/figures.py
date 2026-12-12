"""Potong gambar soal (ilustrasi, pilihan bergambar) dari halaman dokumen.

Saat ekstraksi mode gambar, AI memberi kotak gambar [ymin, xmin, ymax, xmax] skala 0-1000. Halaman PDF
dirender dengan pypdfium2, lalu dipotong dengan Pillow. Hasilnya PNG yang disimpan ke Media Library dan
ditempel ke soal, bersama penjelasan isi gambar.
"""
import io

from app.services.document_reader import MIME_BY_EXT

MAX_SIDE = 1600
PAD = 15  # dalam skala 0-1000, agar tepi gambar tidak terpotong


class FigureError(RuntimeError):
    pass


def render_page(data: bytes, mime: str, page_number: int):
    from PIL import Image
    if mime == MIME_BY_EXT["pdf"]:
        import pypdfium2 as pdfium
        try:
            pdf = pdfium.PdfDocument(data)
            if not 1 <= page_number <= len(pdf):
                raise FigureError("Halaman tidak ada")
            page = pdf[page_number - 1]
            w, h = page.get_size()
            scale = min(3.0, 2000 / max(w, h, 1))
            return page.render(scale=scale).to_pil().convert("RGB")
        except FigureError:
            raise
        except Exception as e:  # noqa: BLE001
            raise FigureError(f"Gagal merender halaman PDF: {type(e).__name__}") from e
    if mime in (MIME_BY_EXT["jpg"], MIME_BY_EXT["png"]):
        try:
            img = Image.open(io.BytesIO(data))
            img.load()
            return img.convert("RGB")
        except Exception as e:  # noqa: BLE001
            raise FigureError("Gambar tidak bisa dibaca") from e
    raise FigureError("Format dokumen ini tidak punya gambar halaman")


def crop_png(data: bytes, mime: str, page_number: int, box: list[int]) -> bytes:
    img = render_page(data, mime, page_number)
    w, h = img.size
    y0, x0, y1, x1 = box
    left, top = max(0, (x0 - PAD) * w // 1000), max(0, (y0 - PAD) * h // 1000)
    right, bottom = min(w, (x1 + PAD) * w // 1000), min(h, (y1 + PAD) * h // 1000)
    if right - left < 10 or bottom - top < 10:
        raise FigureError("Kotak gambar terlalu kecil")
    out = img.crop((left, top, right, bottom))
    out.thumbnail((MAX_SIDE, MAX_SIDE))
    buf = io.BytesIO()
    out.save(buf, format="PNG", optimize=True)
    return buf.getvalue()
