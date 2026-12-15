"""Ekspor transkrip ke TXT, SRT, VTT, dan DOCX.

- SRT: nomor urut, `HH:MM:SS,mmm --> HH:MM:SS,mmm`, teks, baris kosong (format SubRip standar).
- VTT: header `WEBVTT`, `HH:MM:SS.mmm --> HH:MM:SS.mmm`, karakter & < > di-escape sesuai spesifikasi W3C WebVTT,
  dan teks tidak boleh mengandung `-->`.
- Waktu selalu urut dan end > start (durasi minimum 0,2 detik tanpa melewati awal segmen berikutnya).
"""
import io
import re
from dataclasses import dataclass


@dataclass
class ExportSegment:
    start: float
    end: float
    text: str


@dataclass
class ExportTopic:
    title: str
    summary: str
    keywords: list[str]
    start: float
    end: float
    segments: list[ExportSegment]


def _clock(t: float, sep: str) -> str:
    ms = max(0, int(round(t * 1000)))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}"


def short_clock(t: float) -> str:
    s = max(0, int(t))
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def cue_times(segs: list[ExportSegment]) -> list[tuple[float, float]]:
    out = []
    for i, s in enumerate(segs):
        start = max(0.0, s.start)
        if out and start < out[-1][1]:
            start = out[-1][1]
        end = max(s.end, start + 0.2)
        nxt = segs[i + 1].start if i + 1 < len(segs) else None
        if nxt is not None and end > nxt and nxt > start:
            end = nxt
        if end <= start:
            end = start + 0.2
        out.append((start, end))
    return out


def _one_line(text: str) -> str:
    return re.sub(r"\s*\n\s*", " ", text).strip()


def to_srt(segs: list[ExportSegment]) -> str:
    blocks = []
    for i, (s, (a, b)) in enumerate(zip(segs, cue_times(segs), strict=True), start=1):
        blocks.append(f"{i}\n{_clock(a, ',')} --> {_clock(b, ',')}\n{_one_line(s.text)}\n")
    return "\n".join(blocks)


def _vtt_escape(text: str) -> str:
    text = text.replace("-->", "→")
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def to_vtt(segs: list[ExportSegment]) -> str:
    out = ["WEBVTT", ""]
    for s, (a, b) in zip(segs, cue_times(segs), strict=True):
        out += [f"{_clock(a, '.')} --> {_clock(b, '.')}", _vtt_escape(_one_line(s.text)), ""]
    return "\n".join(out)


def to_txt(title: str, meta_lines: list[str], segs: list[ExportSegment], topics: list[ExportTopic] | None) -> str:
    out = [title, *meta_lines, ""]
    if topics:
        for n, t in enumerate(topics, start=1):
            out.append(f"== Topik {n}: {t.title} ({short_clock(t.start)} - {short_clock(t.end)}) ==")
            if t.summary:
                out.append(f"Ringkasan: {t.summary}")
            if t.keywords:
                out.append("Kata kunci: " + ", ".join(t.keywords))
            out.append("")
            out += [f"[{short_clock(s.start)}] {_one_line(s.text)}" for s in t.segments]
            out.append("")
    else:
        out += [f"[{short_clock(s.start)}] {_one_line(s.text)}" for s in segs]
    return "\n".join(out).rstrip() + "\n"


def to_docx(title: str, meta_lines: list[str], segs: list[ExportSegment], topics: list[ExportTopic] | None) -> bytes:
    from docx import Document
    from docx.shared import Pt, RGBColor

    doc = Document()
    doc.add_heading(title, level=0)
    for line in meta_lines:
        p = doc.add_paragraph(line)
        p.runs[0].font.size = Pt(9)

    def seg_par(s: ExportSegment):
        p = doc.add_paragraph()
        r = p.add_run(f"[{short_clock(s.start)}] ")
        r.font.color.rgb = RGBColor(0xBD, 0x25, 0x2D)
        r.font.size = Pt(9)
        p.add_run(_one_line(s.text))

    if topics:
        for n, t in enumerate(topics, start=1):
            doc.add_heading(f"{n}. {t.title}", level=1)
            info = doc.add_paragraph(f"{short_clock(t.start)} - {short_clock(t.end)}")
            info.runs[0].font.size = Pt(9)
            if t.summary:
                p = doc.add_paragraph()
                p.add_run("Ringkasan: ").bold = True
                p.add_run(t.summary)
            if t.keywords:
                p = doc.add_paragraph()
                p.add_run("Kata kunci: ").bold = True
                p.add_run(", ".join(t.keywords))
            for s in t.segments:
                seg_par(s)
    else:
        for s in segs:
            seg_par(s)
    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()
