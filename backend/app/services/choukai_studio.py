"""Choukai Studio: deteksi file soal (PDF) dan penggabungannya dengan hasil deteksi audio.

Audio memberi rentang waktu dan transkrip; PDF memberi instruksi, teks pilihan, jumlah pilihan, dan kunci. Keduanya
digabung per (Mondai, nomor soal, sub-soal), tidak pernah per urutan array. Ketidaksesuaian (soal di PDF tanpa audio,
jumlah kunci berbeda, kunci di luar jumlah pilihan) dicatat untuk ditinjau, kuncinya tidak digeser.

Field yang sudah diedit manual setelah PDF diterapkan tidak ditimpa saat PDF diterapkan ulang (dibandingkan dengan
pdf_original). Deteksi ulang audio menyimpan dan mengembalikan isi soal (snapshot/restore) sehingga teks, pilihan,
dan kunci tidak hilang.
"""
from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import Document, User
from app.models.choukai import ChoukaiExam, ChoukaiPdfExtraction, ChoukaiQuestion
from app.services import choukai_pdf as cp

log = logging.getLogger(__name__)

KEYED = ("verified_pdf", "manually_verified")
CONTENT_FIELDS = ("instruction", "question_text", "options", "form_type", "option_count")
SNAPSHOT_FIELDS = CONTENT_FIELDS + ("sub_number", "correct_option", "answer_source", "key_status", "explanation",
                                    "source_page", "key_page", "extraction_confidence", "pdf_original")
AUDIO_FIELDS = ("status", "marker_start", "audio_start", "audio_end", "speech_end", "next_marker_start", "marker_text",
                "marker_raw", "marker_confidence", "sequence_confidence", "boundary_confidence",
                "overall_confidence", "needs_review", "ai_original")


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _now() -> datetime:
    return datetime.now(UTC)


def set_key(q: ChoukaiQuestion, option: int | None, status: str) -> None:
    """Kunci dan asalnya selalu diubah bersama. Hanya kunci terverifikasi yang dipakai untuk menilai."""
    if option is None:
        q.correct_option, q.key_status, q.answer_source = None, "missing", "unavailable"
        return
    q.correct_option = option
    q.key_status = status if status in ("verified_pdf", "manually_verified", "uncertain") else "uncertain"
    q.answer_source = "verified" if q.key_status in KEYED else "ai_suggested"


def label(mondai: int, number: int, sub: int) -> str:
    return f"問題{mondai} {number}番" + (f" 質問{sub}" if sub else "")


# --------------------------------------------------------------------- snapshot saat deteksi ulang audio

def snapshot(exam: ChoukaiExam) -> dict[tuple[int, int], list[dict]]:
    saved: dict[tuple[int, int], list[dict]] = {}
    for s in exam.sections:
        for q in s.questions:
            saved.setdefault((s.mondai_number, q.question_number), []).append(
                {f: getattr(q, f) for f in SNAPSHOT_FIELDS})
    return saved


def restore(exam: ChoukaiExam, saved: dict[tuple[int, int], list[dict]]) -> None:
    for s in exam.sections:
        for q in list(s.questions):
            rows = sorted(saved.get((s.mondai_number, q.question_number), []), key=lambda r: r["sub_number"])
            if not rows:
                continue
            for f, v in rows[0].items():
                setattr(q, f, v)
            for extra in rows[1:]:
                twin = ChoukaiQuestion(exam_id=exam.id, question_number=q.question_number,
                                       **{f: getattr(q, f) for f in AUDIO_FIELDS})
                for f, v in extra.items():
                    setattr(twin, f, v)
                s.questions.append(twin)


# ------------------------------------------------------------------------------------- job PDF

def extraction_out(ext: ChoukaiPdfExtraction | None, doc: Document | None = None) -> dict | None:
    if ext is None:
        return None
    res = ext.result or {}
    return {
        "id": ext.id, "status": ext.status, "stage": ext.stage, "progress": ext.progress,
        "document_id": ext.document_id, "document_name": doc.original_filename if doc else None,
        "page_from": ext.page_from, "page_to": ext.page_to, "page_count": res.get("page_count"),
        "listening_only": ext.listening_only, "engine": ext.engine,
        "pages": res.get("pages", []), "key_page": res.get("key_page"),
        "mondai": [{"mondai": m["mondai"], "option_count": m["option_count"], "page": m["page"],
                    "listed": len(m.get("listed_numbers", []))} for m in res.get("mondai", [])],
        "items": len(res.get("items", [])), "keys": len(res.get("keys", [])),
        "anomalies": res.get("anomalies", []) + ((ext.reconcile or {}).get("anomalies", [])),
        "reconcile": ext.reconcile, "error_message": ext.error_message,
        "started_at": ext.started_at, "completed_at": ext.completed_at,
    }


def get_extraction(db: Session, exam: ChoukaiExam) -> ChoukaiPdfExtraction | None:
    return db.scalar(select(ChoukaiPdfExtraction).where(ChoukaiPdfExtraction.exam_id == exam.id))


def own_pdf(db: Session, user: User, document_id: uuid.UUID) -> Document:
    doc = db.get(Document, document_id)
    if doc is None or doc.owner_id != user.id or doc.deleted_at is not None:
        raise _err(404, "document_not_found", "File PDF tidak ditemukan")
    if doc.mime_type != "application/pdf":
        raise _err(422, "not_pdf", "File soal harus berupa PDF")
    return doc


def start_extraction(db: Session, user: User, exam: ChoukaiExam, document_id: uuid.UUID, page_from: int,
                     page_to: int | None, listening_only: bool) -> ChoukaiPdfExtraction:
    doc = own_pdf(db, user, document_id)
    if page_to is not None and page_to < page_from:
        raise _err(422, "invalid_pages", "Rentang halaman tidak sah")
    ext = get_extraction(db, exam)
    if ext is not None and ext.status in ("queued", "processing") and ext.started_at and \
            (_now() - ext.started_at).total_seconds() < 600:
        raise _err(409, "pdf_extraction_running", "Ekstraksi PDF materi ini masih berjalan")
    if ext is None:
        ext = ChoukaiPdfExtraction(exam_id=exam.id)
        db.add(ext)
    ext.document_id, ext.page_from, ext.page_to, ext.listening_only = doc.id, page_from, page_to, listening_only
    ext.status, ext.stage, ext.progress, ext.error_message = "queued", "Menunggu diproses", 0, None
    ext.started_at, ext.completed_at, ext.result, ext.reconcile = _now(), None, None, None
    db.flush()
    return ext


def run_extraction(extraction_id: uuid.UUID) -> None:
    """Dijalankan di latar belakang (BackgroundTasks) dengan sesi DB sendiri. Tahap ditulis ke DB (bukan progres palsu)."""
    from app.db.session import SessionLocal
    from app.services.storage import get_storage
    with SessionLocal() as db:
        ext = db.get(ChoukaiPdfExtraction, extraction_id)
        if ext is None or ext.status not in ("queued", "processing"):
            return
        doc = db.get(Document, ext.document_id) if ext.document_id else None
        exam = db.get(ChoukaiExam, ext.exam_id)
        step = {"n": 0}

        def stage(msg: str, pct: int | None = None) -> None:
            step["n"] += 1
            ext.stage, ext.progress = msg[:120], pct if pct is not None else min(90, 10 + step["n"] * 12)
            db.commit()

        try:
            ext.status = "processing"
            stage("Membaca PDF dari penyimpanan", 5)
            if doc is None or exam is None:
                raise cp.PdfReadError("File PDF sudah dihapus")
            data = get_storage(doc.storage_backend).get(doc.storage_key)
            total = cp.page_count(data)
            doc.page_count = doc.page_count or total
            stage("Membaca text layer tiap halaman", 10)
            res = cp.extract(data, ext.page_from, ext.page_to, ext.listening_only,
                             get_settings().ocr_tesseract_cmd or None, progress=stage)
            ext.engine = "text_layer+tesseract-jpn" if any(p["method"] == "ocr" for p in res.pages) else "text_layer"
            ext.result = {**res.to_json(), "page_count": total}
            stage("Menggabungkan dengan hasil deteksi audio", 95)
            apply_extraction(db, exam, ext)
            ext.status, ext.stage, ext.progress, ext.completed_at = "completed", "Selesai", 100, _now()
            db.commit()
        except cp.OcrUnavailable as e:
            db.rollback()
            _fail(db, extraction_id, str(e))
        except cp.PdfReadError as e:
            db.rollback()
            _fail(db, extraction_id, str(e))
        except Exception:
            log.exception("Ekstraksi PDF Choukai gagal")
            db.rollback()
            _fail(db, extraction_id, "Ekstraksi PDF gagal. Coba lagi atau periksa file PDF-nya.")


def _fail(db: Session, extraction_id: uuid.UUID, message: str) -> None:
    ext = db.get(ChoukaiPdfExtraction, extraction_id)
    if ext is not None:
        ext.status, ext.error_message, ext.completed_at = "failed", message, _now()
        ext.stage = "Gagal"
        db.commit()


# --------------------------------------------------------------------------- penggabungan audio + PDF

def apply_extraction(db: Session, exam: ChoukaiExam, ext: ChoukaiPdfExtraction) -> dict:
    """Terapkan hasil PDF ke soal materi berdasarkan (Mondai, nomor, sub). Mengembalikan ringkasan penggabungan."""
    from app.services import choukai_service as svc
    res = ext.result or {}
    mondai = {m["mondai"]: m for m in res.get("mondai", [])}
    items = {(i["mondai"], i["number"], i["sub"]): i for i in res.get("items", [])}
    keys = {(k["mondai"], k["number"], k["sub"]): k for k in res.get("keys", [])}
    anomalies: list[dict] = []
    sections = {s.mondai_number: s for s in exam.sections}

    # 1) Sub-soal (質問1/質問2) dari PDF: baris audio tunggal dipecah, klip audio dipakai bersama
    subs: dict[tuple[int, int], set[int]] = {}
    for (m, n, sub) in list(items) + list(keys):
        if sub:
            subs.setdefault((m, n), set()).add(sub)
    for (m, n), want in subs.items():
        sec = sections.get(m)
        rows = [q for q in sec.questions if q.question_number == n] if sec else []
        if not rows:
            continue
        base = min(rows, key=lambda q: q.sub_number)
        if base.sub_number == 0:
            base.sub_number = min(want)
        have = {q.sub_number for q in rows}
        for sub in sorted(want - have):
            twin = ChoukaiQuestion(exam_id=exam.id, question_number=n, sub_number=sub,
                                   **{f: getattr(base, f) for f in AUDIO_FIELDS},
                                   option_count=base.option_count)
            sec.questions.append(twin)
    db.flush()

    # 2) Isi per soal
    matched_items, matched_keys = set(), set()
    filled = keyed = kept = 0
    for s in exam.sections:
        md = mondai.get(s.mondai_number)
        for q in s.questions:
            ident = (s.mondai_number, q.question_number, q.sub_number)
            it = items.get(ident)
            k = keys.get(ident)
            if it is not None:
                matched_items.add(ident)
            if k is not None:
                matched_keys.add(ident)
            if md is None and it is None and k is None:
                continue
            opts = [{"position": o["position"], "text": o["text"]} for o in (it or {}).get("options", [])]
            option_count = (len(opts) or (it or {}).get("option_count") or (md or {}).get("option_count")
                            or q.option_count)
            instr = "\n".join(x for x in [(md or {}).get("instruction", ""), (it or {}).get("instruction", "")]
                              if x).strip() or None
            new = {"instruction": instr, "question_text": ((it or {}).get("prompt") or None),
                   "options": opts, "form_type": "descriptive" if opts else "number",
                   "option_count": max(2, min(6, int(option_count)))}
            prev = q.pdf_original or {}
            for f, v in new.items():
                cur = getattr(q, f)
                edited = (f in prev and cur != prev[f] and cur not in (None, [], "")) or (
                    not prev and f in ("instruction", "question_text", "options") and cur not in (None, [], "")
                    and cur != v)      # diisi manual sebelum PDF pertama diterapkan
                if edited:
                    kept += 1
                    continue
                if f == "option_count" and q.correct_option is not None and v < q.correct_option:
                    anomalies.append({"code": "key_exceeds_options", "mondai": s.mondai_number,
                                      "question": q.question_number,
                                      "message": f"{label(*ident)}: kunci lama melebihi jumlah pilihan PDF ({v})"})
                    set_key(q, None, "missing")
                setattr(q, f, v)
            filled += 1
            q.source_page = (it or {}).get("page") or (md or {}).get("page")
            conf = (it or {}).get("confidence") if it else (md or {}).get("confidence")
            q.extraction_confidence = None if conf is None else round(float(conf), 3)
            if k is not None:
                manual = q.key_status == "manually_verified" and q.correct_option not in (None, k["answer"])
                if manual:
                    kept += 1
                    anomalies.append({"code": "key_manual_differs", "mondai": s.mondai_number,
                                      "question": q.question_number,
                                      "message": f"{label(*ident)}: kunci manual ({q.correct_option}) berbeda dari "
                                                 f"PDF ({k['answer']}); kunci manual dipertahankan"})
                elif not 1 <= k["answer"] <= q.option_count:
                    anomalies.append({"code": "key_exceeds_options", "mondai": s.mondai_number,
                                      "question": q.question_number,
                                      "message": f"{label(*ident)}: kunci PDF {k['answer']} di luar pilihan "
                                                 f"1–{q.option_count}; tidak diterapkan"})
                    if q.key_status != "manually_verified":
                        set_key(q, None, "missing")
                else:
                    set_key(q, k["answer"], "verified_pdf" if k.get("confidence", 1) >= 0.9 else "uncertain")
                    q.key_page = k["page"]
                    keyed += 1
            new["correct_option"] = q.correct_option
            q.pdf_original = new
            if md is not None and q.question_number not in (md.get("listed_numbers") or []) and \
                    md.get("listed_numbers") and it is None:
                anomalies.append({"code": "pdf_question_not_printed", "mondai": s.mondai_number,
                                  "question": q.question_number,
                                  "message": f"{label(*ident)} ada di audio/kunci tetapi tidak tercetak di PDF"})

    # 3) Hal yang ada di PDF tetapi tidak punya pasangan soal audio: dicatat, tidak digeser
    for ident in sorted(set(items) - matched_items):
        anomalies.append({"code": "pdf_question_without_audio", "mondai": ident[0], "question": ident[1],
                          "message": f"{label(*ident)} ada di PDF tetapi tidak ada di struktur audio"})
    for ident in sorted(set(keys) - matched_keys):
        anomalies.append({"code": "key_without_question", "mondai": ident[0], "question": ident[1],
                          "message": f"Kunci {label(*ident)} tidak punya pasangan soal di struktur audio"})
    for m, sec in sections.items():
        n_keys = len({(k[1], k[2]) for k in keys if k[0] == m})
        n_rows = len(sec.questions)
        if keys and n_keys != n_rows:
            anomalies.append({"code": "key_count_mismatch", "mondai": m,
                              "message": f"問題{m}: {n_keys} kunci di PDF, {n_rows} soal di struktur"})
    for m in mondai:
        if m not in sections:
            anomalies.append({"code": "pdf_mondai_without_audio", "mondai": m,
                              "message": f"問題{m} ada di PDF tetapi tidak ada di struktur audio"})
    db.flush()
    summary = {"filled": filled, "keyed": keyed, "kept_manual": kept, "anomalies": anomalies,
               "applied_at": _now().isoformat()}
    ext.reconcile = summary
    svc._recompute_status(exam)
    db.flush()
    user = db.get(User, exam.owner_id)
    if exam.status == "published":
        svc._sync_to_bank(db, user, exam)
    else:
        svc._auto_publish(db, user, exam)
    return summary


def reapply(db: Session, user: User, exam: ChoukaiExam) -> ChoukaiPdfExtraction:
    ext = get_extraction(db, exam)
    if ext is None or ext.status != "completed":
        raise _err(409, "pdf_not_extracted", "Belum ada hasil ekstraksi PDF untuk materi ini")
    apply_extraction(db, exam, ext)
    return ext
