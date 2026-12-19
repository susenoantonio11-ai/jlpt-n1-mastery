"""Bacaan bersama (Shared Passage) 読解: satu bacaan disimpan sekali, soal-soalnya ditautkan lewat passage_id.

Alur (docs/39-shared-reading-passages.md):
1. Ekstraksi job yang sudah ada (OCR lokal / AI) -> screening pass 2 (jlpt_screening) menemukan batas bacaan dan soal
   yang merujuknya. sync_from_screening() menyimpan SATU record reading_passages per bacaan (upsert per job + key,
   idempotent) dan menautkan kandidat (extracted_questions.passage_id + question_order).
2. Hasil "Proses dengan AI" menyalin teks bacaan ke setiap soal (passage_ja). dedupe_ai_passages() mengelompokkan
   salinan yang identik di halaman berdekatan menjadi satu record. Mirip tapi tidak identik = Needs Review, tidak
   digabung.
3. Content Studio: admin mereview bacaan sekali (edit teks berlaku ke semua soal), soal satu per satu, dan bisa
   link/unlink, reorder, split, merge. Semua perubahan tercatat di audit_logs.
4. Simpan ke Question Bank: soal ikut passage_id, teks bacaan TIDAK disalin. Bacaan yang belum ditandai reviewed,
   terhapus, atau dari job lain memblokir penyimpanan soalnya (publish guard).

Tidak ada worker, antrean, bucket, atau pipeline OCR baru: modul ini hanya membaca hasil screening yang sudah ada.
"""
from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.models import Document, ExtractedQuestion, ExtractionJob, Question, ReadingPassage, User
from app.models.enums import ReviewStatus
from app.services import audit
from app.services import jlpt_screening as js

STORED_ROLES = ("reading", "text_grammar", "possible_reading")
AI_MIN_CHARS = 80
AI_SAME = 0.97       # salinan bacaan dari AI per soal: dianggap bacaan yang sama
AI_SIMILAR = 0.85    # mirip tapi tidak identik: dipisah + possible_duplicate_passage


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _now() -> datetime:
    return datetime.now(UTC)


# ------------------------------------------------------------------ sinkronisasi dari screening

def _ocr_conf(job: ExtractionJob, pages: list[int]) -> float | None:
    vals = [u.get("ocr_confidence") for u in job.pages or []
            if u.get("method") == "local_ocr" and set(u.get("pages") or []) & set(pages)
            and u.get("ocr_confidence") is not None]
    return round(min(vals), 3) if vals else None


def _cand_passage_text(c: ExtractedQuestion) -> str | None:
    if c.edited and c.edited.get("passage_ja"):
        return c.edited["passage_ja"]
    return (c.detected or {}).get("passage_ja")


def sync_from_screening(db: Session, job: ExtractionJob, doc: Document, rows: list[ExtractedQuestion],
                        results: dict, summary: dict) -> dict[str, ReadingPassage]:
    """Upsert satu record per bacaan hasil screening dan tautkan kandidat. Aman diulang (hasil sama untuk input sama).
    - Teks yang sudah diedit admin (text_edited) tidak ditimpa. Bacaan yang di-merge admin (deleted_at) tidak dihidupkan.
    - Tautan dari admin (passage_link_source=admin) dan kandidat yang sudah disimpan/ditolak tidak diubah."""
    existing = {p.passage_key: p for p in db.scalars(select(ReadingPassage).where(ReadingPassage.job_id == job.id))}
    by_key: dict[str, ReadingPassage] = {}
    order = 0
    for sp in summary.get("passages") or []:
        if sp.get("role") not in STORED_ROLES:
            continue
        order += 1
        rec = existing.get(sp["id"])
        if rec is not None and rec.deleted_at is not None:
            continue
        if rec is None:
            rec = ReadingPassage(owner_id=doc.owner_id, job_id=job.id, source_document_id=doc.id,
                                 passage_key=sp["id"], origin="screening", passage_text=sp["text"])
            db.add(rec)
        elif not rec.text_edited and rec.passage_text != sp["text"]:
            rec.review_status, rec.reviewed_at, rec.reviewed_by = "needs_review", None, None   # isi berubah
        if not rec.text_edited:
            rec.passage_text = sp["text"]
        pages = [p for p in (sp.get("pages") or [sp.get("page")]) if p]
        rec.jlpt_level = summary.get("level")
        rec.role = sp.get("role") or "reading"
        rec.section = "grammar" if rec.role == "text_grammar" else "reading"
        rec.passage_order = order
        rec.page_start = min(pages) if pages else sp.get("page")
        rec.page_end = max(pages) if pages else sp.get("page_end")
        rec.source_refs = sp.get("refs") or []
        rec.features = sp.get("features")
        rec.ocr_confidence = _ocr_conf(job, pages)
        rec.review_flags = sorted(set(sp.get("flags") or []))
        by_key[sp["id"]] = rec
    db.flush()

    for c in rows:
        if c.passage_link_source == "admin" or c.review_status != ReviewStatus.PENDING:
            continue
        r = results.get(str(c.id))
        rec = by_key.get(r.passage_id) if r is not None and r.passage_id else None
        c.passage_id = rec.id if rec else None
        c.question_order = (r.passage_order if rec else None)
        c.passage_link_source = "screening" if rec else None
    db.flush()
    dedupe_ai_passages(db, job, doc, rows, summary.get("level"), start_order=order)
    renumber(db, job.id)

    # bacaan lama yang tidak terdeteksi lagi: dihapus hanya bila tidak diedit dan tidak dirujuk apa pun
    linked = _linked_ids(db, job.id)
    for key, rec in existing.items():
        if key in by_key or rec.deleted_at is not None or rec.origin != "screening":
            continue
        if rec.text_edited or rec.id in linked or _question_count(db, rec.id):
            continue
        db.delete(rec)
    db.flush()
    return by_key


def _linked_ids(db: Session, job_id: uuid.UUID) -> set[uuid.UUID]:
    return set(db.scalars(select(ExtractedQuestion.passage_id).where(ExtractedQuestion.job_id == job_id,
                                                                     ExtractedQuestion.passage_id.is_not(None))))


def _question_count(db: Session, pid: uuid.UUID) -> int:
    return db.scalar(select(func.count()).select_from(Question).where(Question.passage_id == pid,
                                                                       Question.deleted_at.is_(None))) or 0


def dedupe_ai_passages(db: Session, job: ExtractionJob, doc: Document, rows: list[ExtractedQuestion],
                       level: int | None, start_order: int = 0) -> int:
    """Kandidat AI membawa salinan bacaan di tiap soal (passage_ja). Kelompokkan salinan yang sama (dokumen sama,
    halaman berdekatan, teks identik setelah normalisasi) menjadi satu bacaan. Return jumlah bacaan dibuat/diperbarui."""
    existing = {p.passage_key: p for p in db.scalars(select(ReadingPassage).where(
        ReadingPassage.job_id == job.id, ReadingPassage.origin == "ai_dedupe"))}
    groups: list[dict] = []
    for c in sorted(rows, key=lambda x: x.sequence_no):
        if c.passage_id is not None or c.passage_link_source == "admin" or c.review_status != ReviewStatus.PENDING:
            continue
        text = _cand_passage_text(c)
        if not text or len(js.norm(text)) < AI_MIN_CHARS:
            continue
        cat = ((c.edited or {}).get("category") or (c.detected or {}).get("category"))
        if cat == "listening":
            continue   # skrip 聴解 bukan bacaan
        best, best_sim = None, 0.0
        for g in groups:
            near = c.page_number is None or g["page_end"] is None or abs(c.page_number - g["page_end"]) <= 2
            sim = js.similarity(g["text"], text)
            if near and sim > best_sim:
                best, best_sim = g, sim
        if best is not None and best_sim >= AI_SAME:
            best["cands"].append(c)
            if c.page_number:
                best["page_end"] = max(best["page_end"] or c.page_number, c.page_number)
            continue
        g = {"text": text, "cands": [c], "page_start": c.page_number, "page_end": c.page_number, "flags": set()}
        if best is not None and best_sim >= AI_SIMILAR:
            g["flags"].add("possible_duplicate_passage")
            best["flags"].add("possible_duplicate_passage")
        groups.append(g)
    n = 0
    for i, g in enumerate(groups, 1):
        key = f"A{i}"
        rec = existing.get(key)
        if rec is not None and rec.deleted_at is not None:
            continue
        if rec is None:
            rec = ReadingPassage(owner_id=doc.owner_id, job_id=job.id, source_document_id=doc.id, passage_key=key,
                                 origin="ai_dedupe", passage_text=g["text"])
            db.add(rec)
        if not rec.text_edited:
            rec.passage_text = g["text"]
        rec.jlpt_level, rec.role, rec.section = level, "reading", "reading"
        rec.passage_order = start_order + i
        rec.page_start, rec.page_end = g["page_start"], g["page_end"]
        rec.source_refs = [{"candidate": str(c.id), "page": c.page_number} for c in g["cands"]]
        flags = set(g["flags"])
        if len(g["cands"]) == 1:
            flags.add("question_grouping_uncertain")   # salinan tunggal: belum ada bukti soal lain merujuknya
        rec.review_flags = sorted(flags)
        db.flush()
        for j, c in enumerate(g["cands"], 1):
            c.passage_id, c.question_order, c.passage_link_source = rec.id, j, "screening"
        n += 1
    db.flush()
    return n


def renumber(db: Session, job_id: uuid.UUID) -> None:
    """question_order 1..N per bacaan, mengikuti urutan yang ada lalu urutan dokumen. Tidak ada batas jumlah soal."""
    rows = list(db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.job_id == job_id,
                                                           ExtractedQuestion.passage_id.is_not(None))))
    by_p: dict[uuid.UUID, list[ExtractedQuestion]] = {}
    for c in rows:
        by_p.setdefault(c.passage_id, []).append(c)
    for cs in by_p.values():
        cs.sort(key=lambda c: (c.question_order if c.question_order is not None else 10**6, c.sequence_no))
        for i, c in enumerate(cs, 1):
            c.question_order = i
    db.flush()


def strip_meta_text(meta: dict, by_key: dict[str, ReadingPassage]) -> dict:
    """Teks bacaan tidak disimpan dua kali: meta screening hanya menyimpan ringkasan + id record."""
    sc = dict(meta.get("screening") or {})
    out = []
    for p in sc.get("passages") or []:
        rec = by_key.get(p.get("id"))
        q = {k: v for k, v in p.items() if k != "text"}
        if rec is not None:
            q["record_id"] = str(rec.id)
        else:
            q["text"] = p.get("text")   # bacaan konteks (bukan 読解) tetap di meta, tidak dipakai soal
        out.append(q)
    sc["passages"] = out
    meta["screening"] = sc
    return meta


# ------------------------------------------------------------------ output

def _brief(rec: ReadingPassage, cands: list[ExtractedQuestion] | None = None, doc: Document | None = None) -> dict:
    cands = cands or []
    return {
        "id": rec.passage_key or str(rec.id)[:8], "record_id": str(rec.id), "job_id": str(rec.job_id) if rec.job_id else None,
        "jlpt_level": rec.jlpt_level, "section": rec.section, "role": rec.role, "title": rec.title,
        "passage_order": rec.passage_order, "page": rec.page_start, "page_start": rec.page_start,
        "page_end": rec.page_end, "review_status": rec.review_status, "review_flags": list(rec.review_flags or []),
        "text_edited": rec.text_edited, "origin": rec.origin, "ocr_confidence": rec.ocr_confidence,
        "features": rec.features, "source_refs": rec.source_refs or [],
        "source": {"document_id": str(rec.source_document_id) if rec.source_document_id else None,
                   "filename": doc.original_filename if doc is not None else None,
                   "page_start": rec.page_start, "page_end": rec.page_end},
        "question_ids": [str(c.id) for c in cands],
        "question_count": len(cands),
        "reviewed_at": rec.reviewed_at.isoformat() if rec.reviewed_at else None,
    }


def passage_dict(rec: ReadingPassage, cands: list[ExtractedQuestion], doc: Document | None = None,
                 with_text: bool = True) -> dict:
    d = _brief(rec, cands, doc)
    if with_text:
        d["text"] = rec.passage_text
    return d


def job_passages(db: Session, job_id: uuid.UUID) -> tuple[dict[uuid.UUID, ReadingPassage],
                                                         dict[uuid.UUID, list[ExtractedQuestion]]]:
    """Semua bacaan aktif job + kandidat tertaut berurutan (2 query, tanpa N+1)."""
    recs = {p.id: p for p in db.scalars(select(ReadingPassage).where(ReadingPassage.job_id == job_id,
                                                                    ReadingPassage.deleted_at.is_(None)))}
    linked: dict[uuid.UUID, list[ExtractedQuestion]] = {pid: [] for pid in recs}
    for c in db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.job_id == job_id,
                                                        ExtractedQuestion.passage_id.is_not(None))
                        .order_by(ExtractedQuestion.question_order, ExtractedQuestion.sequence_no)):
        if c.passage_id in linked:
            linked[c.passage_id].append(c)
    return recs, linked


def list_grouped(db: Session, user: User, job_id: uuid.UUID, page: int = 1, size: int = 50) -> dict:
    from app.services.import_service import own_job
    job, doc = own_job(db, user, job_id)
    recs, linked = job_passages(db, job.id)
    ordered = sorted(recs.values(), key=lambda r: (r.passage_order or 10**6, r.page_start or 10**6, r.created_at))
    total = len(ordered)
    chunk = ordered[(page - 1) * size: page * size]
    items = []
    for r in chunk:
        cs = linked.get(r.id, [])
        d = passage_dict(r, cs, doc, with_text=False)
        d["chars"] = len(js.norm(r.passage_text))
        d["questions"] = [{"id": str(c.id), "question_order": c.question_order, "number": (c.detected or {}).get("number"),
                           "page": c.page_number, "review_status": c.review_status.value,
                           "link_source": c.passage_link_source} for c in cs]
        d["pending"] = sum(1 for c in cs if c.review_status == ReviewStatus.PENDING)
        items.append(d)
    unlinked_reading = db.scalar(select(func.count()).select_from(ExtractedQuestion).where(
        ExtractedQuestion.job_id == job.id, ExtractedQuestion.passage_id.is_(None),
        ExtractedQuestion.detected["screening"]["group"].astext == "reading")) or 0
    return {"items": items, "total": total, "page": page, "size": size,
            "needs_review": sum(1 for r in recs.values() if r.review_status != "reviewed"),
            "unlinked_reading_questions": unlinked_reading}


def _own_passage(db: Session, user: User, pid: uuid.UUID) -> ReadingPassage:
    rec = db.get(ReadingPassage, pid)
    if rec is None or rec.owner_id != user.id or rec.deleted_at is not None:
        raise _err(404, "passage_not_found", "Bacaan tidak ditemukan")
    return rec


def get_passage(db: Session, user: User, pid: uuid.UUID) -> dict:
    from app.services.import_service import candidate_out
    rec = _own_passage(db, user, pid)
    doc = db.get(Document, rec.source_document_id) if rec.source_document_id else None
    cands = list(db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.passage_id == rec.id)
                            .order_by(ExtractedQuestion.question_order, ExtractedQuestion.sequence_no)))
    job = db.get(ExtractionJob, rec.job_id) if rec.job_id else None
    ctx = {rec.id: (rec, cands)}
    qs = db.scalars(select(Question).where(Question.passage_id == rec.id, Question.deleted_at.is_(None))
                    .order_by(Question.question_order, Question.created_at))
    return {"passage": passage_dict(rec, cands, doc),
            "questions": [candidate_out(db, user, c, job, passages=ctx) for c in cands],
            "saved_questions": [{"id": str(q.id), "code": q.code, "question_order": q.question_order,
                                 "source_question_number": q.source_question_number, "stem_ja": q.stem_ja[:200]}
                                for q in qs]}


# ------------------------------------------------------------------ edit, link, reorder, split, merge

def update_passage(db: Session, user: User, pid: uuid.UUID, *, text: str | None = None, title: str | None = None,
                   review_status: str | None = None, clear_flags: list[str] | None = None) -> ReadingPassage:
    rec = _own_passage(db, user, pid)
    changes: dict = {}
    if text is not None:
        t = text.strip("\n")
        if not t.strip():
            raise _err(422, "empty_passage", "Teks bacaan tidak boleh kosong")
        if t != rec.passage_text:
            changes["text"] = {"before_chars": len(rec.passage_text), "after_chars": len(t)}
            rec.passage_text, rec.text_edited = t, True
            if "passage_text_incomplete" in (rec.review_flags or []):
                rec.review_flags = [f for f in rec.review_flags if f != "passage_text_incomplete"]
    if title is not None and title != (rec.title or ""):
        changes["title"] = True
        rec.title = title.strip()[:200] or None
    if clear_flags:
        rec.review_flags = [f for f in rec.review_flags or [] if f not in set(clear_flags)]
        changes["cleared_flags"] = clear_flags
    if review_status is not None and review_status != rec.review_status:
        if review_status == "reviewed":
            _check_links_valid(db, rec)
            rec.reviewed_at, rec.reviewed_by = _now(), user.id
        else:
            rec.reviewed_at, rec.reviewed_by = None, None
        changes["review_status"] = [rec.review_status, review_status]
        rec.review_status = review_status
    if changes:
        audit.record(db, "passage.updated", user.id, "reading_passage", str(rec.id), meta=changes)
    _touch_questions(db, rec, text_changed="text" in changes)
    db.flush()
    return rec


def _touch_questions(db: Session, rec: ReadingPassage, text_changed: bool = False) -> None:
    """Soal tersimpan yang memakai bacaan ini ikut berubah (Question Bank mendeteksi isi berubah). Bila teks berubah,
    furigana analisis dihapus dan penjelasan AI ditandai usang, sama seperti edit soal biasa."""
    rec.updated_at = _now()
    for q in db.scalars(select(Question).where(Question.passage_id == rec.id, Question.deleted_at.is_(None))):
        q.updated_at = _now()
        if text_changed:
            from app.services.ai_service import invalidate_generated
            invalidate_generated(db, q)


def _check_links_valid(db: Session, rec: ReadingPassage) -> None:
    cands = list(db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.passage_id == rec.id)))
    if not cands and not _question_count(db, rec.id):
        raise _err(422, "passage_without_questions", "Bacaan ini belum punya soal tertaut")
    bad = [c for c in cands if rec.job_id is not None and c.job_id != rec.job_id]
    if bad:
        raise _err(422, "incompatible_link", "Ada soal dari dokumen/job lain yang tertaut ke bacaan ini")
    orders = [c.question_order for c in cands]
    if len(set(orders)) != len(orders):
        raise _err(422, "duplicate_order", "Urutan soal di dalam bacaan ganda. Atur ulang urutannya.")


def _job_candidates(db: Session, user: User, rec: ReadingPassage, ids: list[uuid.UUID]) -> list[ExtractedQuestion]:
    from app.services.import_service import _own_candidate
    out = []
    for cid in dict.fromkeys(ids):
        c, job, _ = _own_candidate(db, user, cid)
        if rec.job_id is not None and c.job_id != rec.job_id:
            raise _err(422, "incompatible_link", "Soal dan bacaan berasal dari dokumen/job yang berbeda")
        if c.review_status == ReviewStatus.APPROVED:
            raise _err(409, "already_approved", "Soal sudah disimpan ke Question Bank. Ubah tautannya dari Question Bank.")
        out.append(c)
    return out


def _mark_admin(c: ExtractedQuestion) -> None:
    c.passage_link_source = "admin"
    d = dict(c.detected or {})
    sc = dict(d.get("screening") or {})
    if sc:
        sc["resolved"] = sorted(set(sc.get("resolved") or []) | {"question_without_passage"})
        d["screening"] = sc
        c.detected = d
        flag_modified(c, "detected")


def link(db: Session, user: User, pid: uuid.UUID, ids: list[uuid.UUID]) -> ReadingPassage:
    rec = _own_passage(db, user, pid)
    cands = _job_candidates(db, user, rec, ids)
    old = {c.passage_id for c in cands if c.passage_id and c.passage_id != rec.id}
    top = db.scalar(select(func.max(ExtractedQuestion.question_order)).where(ExtractedQuestion.passage_id == rec.id)) or 0
    for i, c in enumerate(sorted(cands, key=lambda x: x.sequence_no), 1):
        if c.passage_id == rec.id:
            continue
        c.passage_id, c.question_order = rec.id, top + i
        _mark_admin(c)
    _reset_review(rec)
    for o in old:
        o_rec = db.get(ReadingPassage, o)
        if o_rec is not None:
            _reset_review(o_rec)
    audit.record(db, "passage.linked", user.id, "reading_passage", str(rec.id),
                 meta={"candidates": [str(c.id) for c in cands], "from": [str(o) for o in old]})
    db.flush()
    if rec.job_id:
        renumber(db, rec.job_id)
    return rec


def unlink(db: Session, user: User, pid: uuid.UUID, ids: list[uuid.UUID]) -> ReadingPassage:
    rec = _own_passage(db, user, pid)
    cands = _job_candidates(db, user, rec, ids)
    for c in cands:
        if c.passage_id != rec.id:
            raise _err(422, "not_linked", "Soal ini tidak tertaut ke bacaan ini")
        c.passage_id, c.question_order = None, None
        c.passage_link_source = "admin"
    _reset_review(rec)
    audit.record(db, "passage.unlinked", user.id, "reading_passage", str(rec.id),
                 meta={"candidates": [str(c.id) for c in cands]})
    db.flush()
    if rec.job_id:
        renumber(db, rec.job_id)
    return rec


def reorder(db: Session, user: User, pid: uuid.UUID, ids: list[uuid.UUID]) -> ReadingPassage:
    rec = _own_passage(db, user, pid)
    current = list(db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.passage_id == rec.id)))
    if sorted(map(str, ids)) != sorted(str(c.id) for c in current) or len(set(ids)) != len(ids):
        raise _err(422, "bad_order", "Urutan harus berisi semua soal yang tertaut ke bacaan ini, masing-masing sekali")
    by_id = {c.id: c for c in current}
    before = [str(c.id) for c in sorted(current, key=lambda c: c.question_order or 0)]
    for i, cid in enumerate(ids, 1):
        by_id[cid].question_order = i
        by_id[cid].passage_link_source = "admin"
    audit.record(db, "passage.reordered", user.id, "reading_passage", str(rec.id),
                 meta={"before": before, "after": [str(i) for i in ids]})
    db.flush()
    return rec


def split(db: Session, user: User, pid: uuid.UUID, ids: list[uuid.UUID], split_at: int | None,
          confirm: bool) -> ReadingPassage:
    """Pisahkan bacaan: soal terpilih pindah ke bacaan baru. split_at (offset karakter) memotong teks; tanpa split_at
    teks bacaan baru disalin dari bacaan asal dan wajib diperiksa admin (Needs Review)."""
    if not confirm:
        raise _err(422, "confirm_required", "Pemisahan bacaan butuh konfirmasi eksplisit")
    rec = _own_passage(db, user, pid)
    cands = _job_candidates(db, user, rec, ids)
    if any(c.passage_id != rec.id for c in cands):
        raise _err(422, "not_linked", "Hanya soal yang tertaut ke bacaan ini yang bisa dipisahkan")
    remaining = db.scalar(select(func.count()).select_from(ExtractedQuestion).where(
        ExtractedQuestion.passage_id == rec.id, ExtractedQuestion.id.not_in([c.id for c in cands]))) or 0
    if remaining == 0 and not _question_count(db, rec.id):
        raise _err(422, "split_all", "Sisakan minimal satu soal di bacaan asal (atau pakai Lepas tautan)")
    text = rec.passage_text
    if split_at is not None:
        if not 0 < split_at < len(text):
            raise _err(422, "bad_split", "Posisi potong harus di dalam teks bacaan")
        first, second = text[:split_at].rstrip(), text[split_at:].lstrip("\n")
        if not first.strip() or not second.strip():
            raise _err(422, "bad_split", "Kedua bagian bacaan harus berisi teks")
    else:
        first, second = text, text
    n = db.scalar(select(func.count()).select_from(ReadingPassage).where(ReadingPassage.job_id == rec.job_id)) or 0
    new = ReadingPassage(owner_id=rec.owner_id, job_id=rec.job_id, source_document_id=rec.source_document_id,
                         passage_key=f"{rec.passage_key or 'P'}-S{n + 1}", jlpt_level=rec.jlpt_level, section=rec.section,
                         role=rec.role, passage_text=second, passage_order=(rec.passage_order or 0),
                         page_start=rec.page_start, page_end=rec.page_end, source_refs=list(rec.source_refs or []),
                         features=None, ocr_confidence=rec.ocr_confidence, origin="split", text_edited=True,
                         review_flags=["passage_boundary_uncertain"])
    db.add(new)
    db.flush()
    if split_at is not None:
        rec.passage_text, rec.text_edited = first, True
    for i, c in enumerate(sorted(cands, key=lambda x: (x.question_order or 0, x.sequence_no)), 1):
        c.passage_id, c.question_order = new.id, i
        _mark_admin(c)
    _reset_review(rec)
    audit.record(db, "passage.split", user.id, "reading_passage", str(rec.id),
                 meta={"new_passage": str(new.id), "candidates": [str(c.id) for c in cands], "split_at": split_at})
    db.flush()
    if rec.job_id:
        renumber(db, rec.job_id)
    return new


def merge(db: Session, user: User, ids: list[uuid.UUID], confirm: bool) -> ReadingPassage:
    """Gabungkan bacaan (urutan sesuai ids): teks disambung, semua soal pindah ke bacaan pertama, bacaan lain
    di-soft-delete (deleted_at) supaya bisa ditelusuri di audit."""
    if not confirm:
        raise _err(422, "confirm_required", "Penggabungan bacaan butuh konfirmasi eksplisit")
    if len(set(ids)) < 2:
        raise _err(422, "merge_needs_two", "Pilih minimal dua bacaan untuk digabung")
    recs = [_own_passage(db, user, i) for i in dict.fromkeys(ids)]
    if len({r.job_id for r in recs}) != 1:
        raise _err(422, "incompatible_link", "Bacaan dari dokumen/job berbeda tidak bisa digabung")
    target, others = recs[0], recs[1:]
    top = db.scalar(select(func.max(ExtractedQuestion.question_order)).where(
        ExtractedQuestion.passage_id == target.id)) or 0
    moved = []
    for o in others:
        for c in db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.passage_id == o.id)
                            .order_by(ExtractedQuestion.question_order, ExtractedQuestion.sequence_no)):
            top += 1
            c.passage_id, c.question_order = target.id, top
            _mark_admin(c)
            moved.append(str(c.id))
        for q in db.scalars(select(Question).where(Question.passage_id == o.id)):
            q.passage_id = target.id
        if o.passage_text.strip() and js.similarity(target.passage_text, o.passage_text) < 0.97:
            target.passage_text = f"{target.passage_text}\n{o.passage_text}"
        pages = [p for p in (target.page_start, target.page_end, o.page_start, o.page_end) if p]
        if pages:
            target.page_start, target.page_end = min(pages), max(pages)
        target.source_refs = list(target.source_refs or []) + list(o.source_refs or [])
        o.deleted_at = _now()
    target.text_edited = True
    target.review_flags = sorted(set(target.review_flags or []) - {"possible_duplicate_passage"})
    _reset_review(target)
    audit.record(db, "passage.merged", user.id, "reading_passage", str(target.id),
                 meta={"merged": [str(o.id) for o in others], "candidates": moved})
    db.flush()
    if target.job_id:
        renumber(db, target.job_id)
    return target


def _reset_review(rec: ReadingPassage) -> None:
    rec.review_status, rec.reviewed_at, rec.reviewed_by = "needs_review", None, None


# ------------------------------------------------------------------ publish guard

def approve_problem(db: Session, c: ExtractedQuestion) -> tuple[ReadingPassage | None, str | None]:
    """(bacaan, alasan ditolak). Soal tertaut bacaan hanya boleh disimpan bila tautannya valid dan bacaan sudah
    ditandai reviewed oleh admin."""
    if c.passage_id is None:
        return None, None
    rec = db.get(ReadingPassage, c.passage_id)
    if rec is None or rec.deleted_at is not None:
        return None, "Bacaan bersama soal ini sudah tidak ada. Tautkan ulang soal ke bacaan yang benar."
    if rec.job_id is not None and rec.job_id != c.job_id:
        return rec, "Soal tertaut ke bacaan dari dokumen lain. Perbaiki tautannya."
    if rec.review_status != "reviewed":
        return rec, (f"Bacaan bersama {rec.passage_key or ''} belum ditandai sudah direview. Periksa teks bacaan dan "
                     "daftar soalnya, lalu klik Tandai bacaan sudah direview.").replace("  ", " ")
    return rec, None


# ------------------------------------------------------------------ data lama (backfill, dry-run dulu)

def backfill(db: Session, *, owner_id: uuid.UUID | None = None, rescreen_jobs: bool = True) -> dict:
    """Tautkan data lama ke bacaan bersama. TIDAK commit: pemanggil memutuskan commit (apply) atau rollback (dry-run).

    1. Job import lama (teks bacaan masih di meta job): screening diulang supaya bacaan masuk tabel dan kandidat
       pending tertaut. Kandidat yang sudah disimpan/ditolak tidak diubah.
    2. Soal tersimpan yang membawa salinan bacaan yang SAMA (dokumen sama, teks identik setelah normalisasi, halaman
       berdekatan) digabung ke satu bacaan (origin legacy_backfill, reviewed karena isinya sudah lolos review soal).
       passage_ja lama TIDAK dihapus (snapshot untuk rollback). Teks mirip tapi tidak identik = ambigu: tidak
       ditautkan, hanya dilaporkan untuk dicek admin.
    """
    from app.models.enums import Category, ImportTarget
    from app.services import import_screening
    from app.services.import_service import ACTIVE
    report = {"jobs_rescreened": 0, "jobs_skipped_active": 0, "screening_passages": 0, "candidate_links": 0,
              "questions_with_passage_text": 0, "groups": 0, "questions_linked": 0, "duplicate_copies": 0,
              "singletons_left": 0, "ambiguous": [], "group_details": []}
    if rescreen_jobs:
        stmt = (select(ExtractionJob, Document).join(Document, Document.id == ExtractionJob.document_id)
                .where(ExtractionJob.target == ImportTarget.QUESTIONS))
        if owner_id:
            stmt = stmt.where(Document.owner_id == owner_id)
        for job, doc in db.execute(stmt).all():
            sc = (job.meta or {}).get("screening") or {}
            if not sc.get("passages") and not db.scalar(select(func.count()).select_from(ExtractedQuestion).where(
                    ExtractedQuestion.job_id == job.id, ExtractedQuestion.detected["passage_ja"].astext != "")):
                continue
            if job.status in ACTIVE:
                report["jobs_skipped_active"] += 1
                continue
            import_screening.run(db, job, doc)
            report["jobs_rescreened"] += 1
        q = select(func.count()).select_from(ReadingPassage).where(ReadingPassage.job_id.is_not(None),
                                                                   ReadingPassage.deleted_at.is_(None))
        report["screening_passages"] = db.scalar(q if not owner_id else q.where(ReadingPassage.owner_id == owner_id)) or 0
        q = select(func.count()).select_from(ExtractedQuestion).where(ExtractedQuestion.passage_id.is_not(None))
        report["candidate_links"] = db.scalar(q) or 0

    stmt = select(Question).where(Question.passage_id.is_(None), Question.passage_ja.is_not(None),
                                  Question.passage_ja != "", Question.deleted_at.is_(None),
                                  Question.category != Category.LISTENING, Question.owner_id.is_not(None))
    if owner_id:
        stmt = stmt.where(Question.owner_id == owner_id)
    qs = list(db.scalars(stmt.order_by(Question.owner_id, Question.source_document_id, Question.source_page,
                                       Question.created_at)))
    report["questions_with_passage_text"] = len(qs)
    origin_cand = {c.question_id: c for c in db.scalars(select(ExtractedQuestion).where(
        ExtractedQuestion.question_id.in_([q.id for q in qs])))} if qs else {}
    buckets: dict[tuple, list[Question]] = {}
    for q in qs:
        buckets.setdefault((q.owner_id, q.source_document_id), []).append(q)
    for (owner, doc_id), items in buckets.items():
        groups: list[dict] = []
        for q in items:
            nt = js.norm(q.passage_ja)
            if len(nt) < 20:
                continue
            placed = False
            for g in groups:
                near = doc_id is None or q.source_page is None or g["page_end"] is None or \
                    abs(q.source_page - g["page_end"]) <= 2
                if nt == g["norm"] and near:
                    g["qs"].append(q)
                    if q.source_page:
                        g["page_end"] = max(g["page_end"] or q.source_page, q.source_page)
                    placed = True
                    break
            if placed:
                continue
            for g in groups:
                if js.similarity(g["text"], q.passage_ja) >= AI_SIMILAR:
                    report["ambiguous"].append({"question": q.code, "similar_to": g["qs"][0].code,
                                                "document_id": str(doc_id) if doc_id else None,
                                                "reason": "possible_duplicate_passage"})
                    break
            groups.append({"norm": nt, "text": q.passage_ja, "qs": [q], "page_start": q.source_page,
                           "page_end": q.source_page})
        for g in groups:
            if len(g["qs"]) < 2:
                report["singletons_left"] += 1
                continue
            # Urutan soal mengikuti nomor tercetak (dari kandidat import asalnya), bukan urutan penyimpanan
            g["qs"].sort(key=lambda q: (q.source_page or 0, _printed_no(origin_cand.get(q.id), q), q.code))
            jobs = {origin_cand[q.id].job_id for q in g["qs"] if q.id in origin_cand}
            flags = [] if doc_id else ["question_grouping_uncertain"]
            rec = ReadingPassage(owner_id=owner, job_id=next(iter(jobs)) if len(jobs) == 1 else None,
                                 source_document_id=doc_id, passage_key=None, role="reading",
                                 section="reading", passage_text=g["text"], page_start=g["page_start"],
                                 page_end=g["page_end"] if (g["page_end"] or 0) >= (g["page_start"] or 0) else g["page_start"],
                                 source_refs=[{"question": str(q.id), "page": q.source_page} for q in g["qs"]],
                                 origin="legacy_backfill", review_flags=flags,
                                 review_status="needs_review" if flags else "reviewed",
                                 reviewed_at=None if flags else _now())
            db.add(rec)
            db.flush()
            for i, q in enumerate(g["qs"], 1):
                q.passage_id, q.question_order = rec.id, i
                c = origin_cand.get(q.id)
                if c is not None and not q.source_question_number:
                    q.source_question_number = (str((c.detected or {}).get("number") or "")[:16]) or None
            report["groups"] += 1
            report["questions_linked"] += len(g["qs"])
            report["duplicate_copies"] += len(g["qs"]) - 1
            report["group_details"].append({"passage_id": str(rec.id), "document_id": str(doc_id) if doc_id else None,
                                            "questions": [q.code for q in g["qs"]], "pages": [g["page_start"], g["page_end"]],
                                            "status": rec.review_status})
    db.flush()
    return report


def _printed_no(c: ExtractedQuestion | None, q: Question) -> int:
    raw = q.source_question_number or ((c.detected or {}).get("number") if c is not None else None) or ""
    digits = "".join(ch for ch in str(raw) if ch.isdigit())
    return int(digits) if digits else 10**6


def rollback_backfill(db: Session, owner_id: uuid.UUID | None = None) -> dict:
    """Lepas tautan hasil backfill data lama (passage_ja lama masih utuh, jadi soal kembali seperti semula)."""
    stmt = select(ReadingPassage).where(ReadingPassage.origin == "legacy_backfill")
    if owner_id:
        stmt = stmt.where(ReadingPassage.owner_id == owner_id)
    n_p = n_q = 0
    for rec in db.scalars(stmt):
        for q in db.scalars(select(Question).where(Question.passage_id == rec.id)):
            q.passage_id, q.question_order = None, None
            n_q += 1
        db.delete(rec)
        n_p += 1
    db.flush()
    return {"passages_removed": n_p, "questions_unlinked": n_q}
