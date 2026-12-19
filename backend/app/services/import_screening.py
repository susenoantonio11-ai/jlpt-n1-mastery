"""Integrasi screening JLPT (jlpt_screening) dengan job Document Import / Content Studio.

- run(): pass 2 setelah semua halaman selesai (dipanggil _finalize) dan lewat endpoint rescreen (idempotent).
- Hasil disimpan di JSONB yang sudah ada: extraction_jobs.meta["screening"] dan extracted_questions.detected
  ["screening"]. Kandidat yang sudah disimpan/ditolak atau sudah diedit admin tidak diubah isinya (hanya ringkasan
  dihitung ulang).
- Bacaan bersama 読解 disimpan SATU KALI di tabel reading_passages (reading_passages.sync_from_screening), kandidat
  ditautkan lewat extracted_questions.passage_id. Meta job hanya menyimpan ringkasan + record_id, bukan teksnya.
- Manifest halaman dihitung dari unit job setiap kali dibaca, jadi selalu sesuai status nyata.
- Audio paket (聴解): daftar audio/video di paket materi yang sama + transcript segments untuk player review.
"""
from __future__ import annotations

import logging
import re
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models import Document, ExtractedQuestion, ExtractionJob, MediaAsset, User
from app.models.enums import JobStatus, ReviewStatus
from app.services import jlpt_screening as js

log = logging.getLogger("app.imports.screening")


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _level(job: ExtractionJob, db: Session | None = None, doc: Document | None = None) -> int | None:
    lv = (job.meta or {}).get("jlpt_level")
    if lv:
        return int(lv)
    if db is not None and doc is not None:
        m = material_for(db, doc)
        if m is not None and m.jlpt_level:
            return int(m.jlpt_level)
    return None


def material_for(db: Session, doc: Document):
    from app.models.learning_material import LearningMaterial, LearningMaterialAsset
    m = db.scalar(select(LearningMaterial).where(LearningMaterial.document_id == doc.id).limit(1))
    if m is not None:
        return m
    link = db.scalar(select(LearningMaterialAsset).where(LearningMaterialAsset.document_id == doc.id).limit(1))
    return db.get(LearningMaterial, link.material_id) if link is not None else None


def _locate_line(units_by_index: dict[int, dict], units: list[dict], c: ExtractedQuestion) -> tuple[int, int]:
    d = c.detected or {}
    if d.get("unit_index") is not None and d.get("line_no") is not None:
        return int(d["unit_index"]), int(d["line_no"])
    probe = re.sub(r"\s", "", (d.get("stem_ja") or ""))[:10]
    for u in units:
        if c.page_number and c.page_number not in (u.get("pages") or []):
            continue
        for i, ln in enumerate((u.get("text") or "").splitlines()):
            if probe and probe in re.sub(r"\s|</?u>", "", ln):
                return u["index"], i
    for u in units:
        if c.page_number in (u.get("pages") or []):
            return u["index"], 0
    return (units[-1]["index"] if units else 0), 10**6


def run(db: Session, job: ExtractionJob, doc: Document | None = None) -> dict:
    """Pass 2 screening seluruh dokumen. Aman diulang (hasil sama untuk input sama)."""
    units = list(job.pages or [])
    by_index = {u["index"]: u for u in units}
    rows = list(db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.job_id == job.id)
                           .order_by(ExtractedQuestion.sequence_no)))
    cands: list[js.Cand] = []
    for c in rows:
        d = c.detected or {}
        ui, line = _locate_line(by_index, units, c)
        u = by_index.get(ui) or {}
        cands.append(js.Cand(
            id=str(c.id), unit=ui, line=line, page=c.page_number, number=d.get("number"), section=d.get("section"),
            category=d.get("category") or "vocabulary", question_type=d.get("question_type"),
            prompt=d.get("prompt_ja"), stem=d.get("stem_ja") or "", options=len(d.get("options") or []),
            target_text=d.get("target_text"), underlined=list(d.get("underlined_spans") or []),
            has_answer=(d.get("answer") or {}).get("source") == "document",
            ocr_confidence=u.get("ocr_confidence") if u.get("method") == "local_ocr" else None,
            base_confidence=c.confidence))
    level = _level(job, db, doc)
    results, summary = js.screen(units, cands, level)
    for c in rows:
        r = results.get(str(c.id))
        if r is None:
            continue
        d = dict(c.detected or {})
        d["screening"] = {
            "version": js.SCREENING_VERSION, "group": r.group, "evidence": r.evidence, "flags": r.flags,
            "passage_id": r.passage_id, "requires_audio": r.requires_audio, "audio_track_refs": r.audio_track_refs,
            "confidence": r.confidence,
        }
        if c.review_status == ReviewStatus.PENDING and c.edited is None:
            if d.get("_rule_category") is None:
                d["_rule_category"] = d.get("category")
            d["category"] = r.category
            if r.question_type:
                d["question_type"] = r.question_type
            c.confidence = r.confidence
        c.detected = d
        flag_modified(c, "detected")
    if doc is None:
        doc = db.get(Document, job.document_id)
    meta = dict(job.meta or {})
    summary["level"] = level
    summary["screened_at"] = datetime.now(UTC).isoformat()
    meta["screening"] = summary
    if doc is not None:
        from app.services import reading_passages
        by_key = reading_passages.sync_from_screening(db, job, doc, rows, results, summary)
        meta = reading_passages.strip_meta_text(meta, by_key)
    job.meta = meta
    flag_modified(job, "meta")
    db.flush()
    return summary


def manifest(job: ExtractionJob, doc: Document) -> dict:
    meta = job.meta or {}
    return js.page_manifest(list(job.pages or []), doc.page_count, meta.get("acknowledged_pages"))


def passage_text(job: ExtractionJob, passage_id: str | None) -> dict | None:
    """Bacaan versi lama (sebelum tabel reading_passages): teksnya ada di meta job. Job baru memakai record."""
    if not passage_id:
        return None
    for p in ((job.meta or {}).get("screening") or {}).get("passages", []):
        if p.get("id") == passage_id:
            return p
    return None


def acknowledge_pages(db: Session, user: User, job: ExtractionJob, doc: Document, pages: list[int], note: str) -> dict:
    """Admin menyatakan halaman gagal/terlewat memang boleh dilewati (mis. halaman sampul rusak). Dicatat di audit."""
    from app.services import audit
    man = manifest(job, doc)
    # needs_review (konflik OCR belum terselesaikan) ikut memblokir publish, jadi juga harus bisa di-acknowledge.
    # queued tidak: halaman itu masih diproses.
    allowed = {r["page"] for r in man["pages"]
               if r["status"] in ("failed", "skipped", "not_processed", "needs_review")}
    bad = [p for p in pages if p not in allowed]
    if bad:
        raise _err(422, "not_blocking", f"Halaman {', '.join(map(str, bad))} tidak gagal/terlewat/perlu review, "
                                        "tidak perlu di-acknowledge")
    meta = dict(job.meta or {})
    meta["acknowledged_pages"] = sorted(set(meta.get("acknowledged_pages") or []) | set(pages))
    meta.setdefault("acknowledgements", []).append({"pages": pages, "by": str(user.id), "note": note[:300],
                                                    "at": datetime.now(UTC).isoformat()})
    job.meta = meta
    flag_modified(job, "meta")
    audit.record(db, "import.pages_acknowledged", user.id, "extraction_job", str(job.id),
                 meta={"pages": pages, "note": note[:300]})
    db.flush()
    return manifest(job, doc)


def reprocess(db: Session, user: User, job: ExtractionJob, doc: Document, scope: str,
              pages: list[int] | None = None) -> int:
    """Baca ulang halaman (OCR lokal di AI Worker untuk halaman scan) tanpa membuat job baru.
    scope=failed: halaman gagal/terlewat. scope=scans: semua halaman scan (mis. untuk mendapatkan garis bawah).
    Kandidat yang masih pending dari halaman itu dihapus agar tidak ganda; yang sudah disimpan/ditolak tetap."""
    from app.services import audit
    from app.services.import_service import ACTIVE
    if job.status in ACTIVE:
        raise _err(409, "job_running", "Proses masih berjalan. Tunggu sampai selesai.")
    if job.engine != "rule":
        raise _err(422, "ai_job", "Proses ulang per halaman hanya untuk mode tanpa AI (OCR lokal). Mulai job baru.")
    units = list(job.pages or [])
    chosen = []
    for u in units:
        up = set(u.get("pages") or [])
        if pages and not (up & set(pages)):
            continue
        if scope == "failed" and u.get("status") in ("failed", "skipped"):
            chosen.append(u)
        elif scope == "scans" and u.get("kind") == "scan":
            chosen.append(u)
    if not chosen:
        raise _err(422, "nothing_to_reprocess", "Tidak ada halaman yang perlu diproses ulang.")
    chosen_pages = sorted({p for u in chosen for p in (u.get("pages") or [])})
    for u in chosen:
        u["status"], u["error"], u["questions"] = "pending", None, 0
        if u.get("kind") == "scan":
            u["method"] = "local_ocr"
            u["ocr_done"] = False
            u["text"] = ""
    stale = db.scalars(select(ExtractedQuestion).where(
        ExtractedQuestion.job_id == job.id, ExtractedQuestion.review_status == ReviewStatus.PENDING,
        or_(ExtractedQuestion.page_number.in_(chosen_pages), ExtractedQuestion.page_number.is_(None))))
    removed = 0
    for c in stale:
        if c.page_number is None and (c.detected or {}).get("unit_index") not in {u["index"] for u in chosen}:
            continue
        db.delete(c)
        removed += 1
    job.pages = units
    flag_modified(job, "pages")
    meta = dict(job.meta or {})
    meta["acknowledged_pages"] = [p for p in meta.get("acknowledged_pages") or [] if p not in chosen_pages]
    # meta["ocr"] dipertahankan: dispatch() menaikkan nomor run, callback run lama ditolak (409)
    meta["reprocess_runs"] = int(meta.get("reprocess_runs") or 0) + 1
    job.meta = meta
    job.status = JobStatus.EXTRACTING
    job.progress_pct = min(job.progress_pct or 0, 90)
    job.finished_at = None
    from app.models.enums import DocumentStatus
    doc.status = DocumentStatus.PROCESSING
    audit.record(db, "import.reprocess", user.id, "extraction_job", str(job.id),
                 meta={"scope": scope, "pages": chosen_pages, "removed_pending": removed})
    db.flush()
    return len(chosen_pages)


# ------------------------------------------------------------------ audio paket (聴解)

def package_audio(db: Session, user: User, job: ExtractionJob, doc: Document) -> list[dict]:
    """Audio/video dalam paket materi yang sama dengan dokumen ini, dengan URL putar bertanda tangan dan transcript
    segments (timestamp). Tidak ada audio yang dipasangkan otomatis ke soal."""
    from app.models import Transcript, TranscriptionJob, TranscriptSegment
    from app.services import learning_material_service as lms
    from app.services.media_service import signed_url
    m = material_for(db, doc)
    if m is None:
        return []
    out = []
    for f in lms.package_files(db, m):
        if f.source != "media" or f.file_type not in ("audio", "video"):
            continue
        a = db.get(MediaAsset, f.file_id)
        if a is None or a.owner_id != user.id:
            continue
        trx = db.scalar(select(Transcript).where(Transcript.media_id == a.id).order_by(Transcript.created_at.desc())
                        .limit(1))
        segs = []
        if trx is not None:
            segs = [{"id": str(s.id), "seq": s.sequence_number, "start_ms": int(round(s.start_time * 1000)),
                     "end_ms": int(round(s.end_time * 1000)), "text": s.text, "confidence": s.confidence,
                     "edited": s.original_text is not None}
                    for s in db.scalars(select(TranscriptSegment).where(TranscriptSegment.transcript_id == trx.id)
                                        .order_by(TranscriptSegment.sequence_number))]
        tj = db.scalar(select(TranscriptionJob).where(TranscriptionJob.media_id == a.id)
                       .order_by(TranscriptionJob.created_at.desc()).limit(1))
        url = signed_url(a.storage_backend, a.storage_key, a.filename, a.mime_type) or f"/api/v1/media/assets/{a.id}/file"
        out.append({
            "asset_id": str(a.id), "title": a.title, "filename": a.filename, "mime_type": a.mime_type,
            "duration_seconds": a.duration_seconds, "role": f.role, "url": url,
            "transcript_id": str(trx.id) if trx else None,
            "transcription_status": (tj.status.value if hasattr(tj.status, "value") else str(tj.status)) if tj else None,
            "engine": ((tj.model_name if tj else None) and f"faster-whisper {tj.model_name}"),
            "track_numbers": js.track_refs(f"{a.title} {a.filename}"),
            "segments": segs,
        })
    return out


def validate_audio_link(db: Session, user: User, asset_id: uuid.UUID | None, start_ms: int | None,
                        end_ms: int | None) -> MediaAsset | None:
    if asset_id is None:
        if start_ms is not None or end_ms is not None:
            raise _err(422, "audio_required", "Pilih audio sebelum mengisi rentang waktu")
        return None
    a = db.get(MediaAsset, asset_id)
    if a is None or a.owner_id != user.id or not (a.mime_type or "").startswith(("audio/", "video/")):
        raise _err(422, "bad_audio", "Audio tidak ditemukan atau bukan file audio/video milik akun ini")
    if (start_ms is None) != (end_ms is None):
        raise _err(422, "bad_range", "Isi awal dan akhir rentang audio, atau kosongkan keduanya")
    if start_ms is not None:
        if start_ms < 0 or end_ms <= start_ms:
            raise _err(422, "bad_range", "Rentang audio tidak valid (akhir harus setelah awal)")
        if a.duration_seconds and end_ms > int(a.duration_seconds * 1000) + 1000:
            raise _err(422, "bad_range", "Rentang audio melebihi durasi file")
    return a


def after_edit(c: ExtractedQuestion, data) -> None:
    """Admin sudah memeriksa dan mengedit: flag yang terselesaikan oleh isian admin ditandai resolved (tidak dihapus,
    supaya riwayat bukti tetap terlihat). Grup section mengikuti kategori yang dipilih admin."""
    d = dict(c.detected or {})
    sc = dict(d.get("screening") or {})
    if not sc:
        return
    resolved = set(sc.get("resolved") or [])
    if data.target_text:
        resolved |= {"underline_missing", "underline_unverified"}
    if data.audio_asset_id:
        resolved.add("audio_link_required")
    group = js.CATEGORY_GROUP.get(data.category.value if hasattr(data.category, "value") else str(data.category))
    if group:
        if group != sc.get("group"):
            sc["group_before_edit"] = sc.get("group")
        sc["group"] = group
        resolved |= {"section_uncertain", "section_conflict", "possible_reading", "category_uncertain",
                     "heading_superseded", "section_from_passage"}
        sc["requires_audio"] = group == "listening"
    if data.correct_position is not None and data.answer_confirmed:
        resolved.add("no_answer_key")
    sc["resolved"] = sorted(resolved)
    sc["admin_reviewed"] = True
    d["screening"] = sc
    c.detected = d
    flag_modified(c, "detected")


# ------------------------------------------------------------------ review OCR per halaman (Content Studio)

def _unit_for_page(job, page: int) -> dict | None:
    for u in job.pages or []:
        if page in (u.get("pages") or []) and len(u.get("pages") or []) == 1:
            return u
    for u in job.pages or []:
        if page in (u.get("pages") or []):
            return u
    return None


def page_ocr_review(job, doc, page: int, data: bytes | None) -> dict:
    """Detail hasil ekstraksi satu halaman untuk admin: metode, engine, status, baris + bbox, konflik cross-check,
    garis bawah, preprocessing, peringatan, dan ukuran sistem koordinat bbox (point PDF / piksel gambar)."""
    u = _unit_for_page(job, page)
    if u is None:
        raise HTTPException(404, detail={"code": "page_not_found", "message": f"Halaman {page} tidak ada di job ini"})
    detail = u.get("ocr_detail") or {}
    width = height = None
    if data:
        try:
            if doc.mime_type == "application/pdf":
                import pymupdf
                with pymupdf.open(stream=data, filetype="pdf") as d:
                    r = d[page - 1].rect
                    width, height = round(r.width, 1), round(r.height, 1)
            else:  # koordinat OCR gambar = piksel setelah ImageOps.exif_transpose dan perbesaran ke lebar >= 1600
                import io

                from PIL import Image, ImageOps
                img = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
                width, height = img.size
                if width < 1600:
                    width, height = 1600, int(height * 1600 / width)
        except Exception:  # noqa: BLE001 - ukuran hanya untuk overlay, review tetap bisa dibuka
            width = height = None
    text = u.get("text") or ""
    return {
        "page": page, "unit": u.get("index"), "kind": u.get("kind"), "status": u.get("status"),
        "ocr_status": u.get("ocr_status"), "method": u.get("method"), "engine": u.get("ocr_engine"),
        "confidence": u.get("ocr_confidence"), "error": u.get("error"),
        "route": (u.get("route") or {}).get("route") or detail.get("route"),
        "route_reason": (u.get("route") or {}).get("reason"),
        "coord_width": width, "coord_height": height,
        "coord_unit": "pt" if doc.mime_type == "application/pdf" else "px",
        "text": text[:20000],
        "lines": detail.get("lines") or [], "conflicts": detail.get("conflicts") or [],
        "underlines": detail.get("underlines") or [], "underline_ambiguous": bool(detail.get("underline_ambiguous")),
        "preprocessing": detail.get("preprocessing") or [], "warnings": detail.get("warnings") or [],
        "seconds": detail.get("seconds"), "lines_truncated": bool(detail.get("lines_truncated")),
    }


def page_image(doc, page: int, data: bytes, dpi: int = 110) -> bytes:
    """Render halaman asli (PNG) untuk dibandingkan dengan hasil OCR di review admin."""
    import io
    if doc.mime_type == "application/pdf":
        import pymupdf
        with pymupdf.open(stream=data, filetype="pdf") as d:
            if not 1 <= page <= d.page_count:
                raise HTTPException(404, detail={"code": "page_not_found", "message": "Halaman tidak ada"})
            return d[page - 1].get_pixmap(dpi=dpi).tobytes("png")
    if page != 1:
        raise HTTPException(404, detail={"code": "page_not_found", "message": "Halaman tidak ada"})
    from PIL import Image, ImageOps
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert("RGB")
    img.thumbnail((1400, 1400 * 3))
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return buf.getvalue()
