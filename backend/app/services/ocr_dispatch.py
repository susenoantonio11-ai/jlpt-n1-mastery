"""OCR dokumen scan lewat AI Worker VPS (antrean Redis/Celery yang sudah dipakai transkripsi).

Alur (semua di VPS Awan, tidak bergantung pada browser atau komputer admin):
1. Backend membuat job ekstraksi (PostgreSQL). Halaman scan ditandai method=local_ocr, status pending.
2. Backend mengirim {job_id, run} ke worker-api (`POST {AI_WORKER_URL}/v1/documents`). Worker-api memasukkan
   task `manabi.ocr_document` ke antrean Celery di Redis (deduplikasi per job_id+run).
3. Worker memanggil `/internal/documents/{id}/start`: mendapat URL GET bertanda tangan berumur pendek ke
   object storage S3 VPS dan daftar halaman yang perlu di-OCR. File diunduh ke folder sementara.
4. Worker menjalankan Tesseract (jpn) per halaman dan mengirim teks + confidence + engine per halaman ke
   `/internal/documents/{id}/page`. Backend menyimpan teks di unit job lalu menjalankan detektor soal berbasis
   pola untuk halaman itu (idempotent: halaman yang sudah masuk tidak diproses dua kali).
5. Setelah halaman terakhir, job selesai (awaiting_review) dan admin meninjau hasil di Content Studio.

Pemulihan: bila worker tidak melapor selama STALE_SECONDS, job dikirim ulang dengan nomor run baru. Callback
dari run lama ditolak 409 sehingga hasil ganda tidak tersimpan.
"""
from __future__ import annotations

import logging
import time
import uuid
from datetime import UTC, datetime

import httpx
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.core.config import get_settings
from app.models import Document, ExtractionJob, User
from app.models.enums import DocumentStatus, ImportTarget, JobStatus

log = logging.getLogger("manabi.ocr.dispatch")
STALE_SECONDS = 30 * 60          # tanpa kabar dari worker selama ini: kirim ulang
RETRY_DISPATCH_SECONDS = 60      # pengiriman gagal: coba lagi setelah ini
ACTIVE = {JobStatus.QUEUED, JobStatus.EXTRACTING, JobStatus.DETECTING, JobStatus.STRUCTURING, JobStatus.ENRICHING}


class Busy(Exception):
    """Job sedang dipegang proses lain (lease). Worker cukup mencoba lagi sebentar lagi."""


def _now() -> datetime:
    return datetime.now(UTC)


def worker_units(job: ExtractionJob) -> list[dict]:
    """Unit scan yang masih menunggu hasil OCR worker."""
    return [u for u in (job.pages or []) if u.get("kind") == "scan" and u.get("method") == "local_ocr"
            and u.get("status") == "pending" and not u.get("ocr_done")]


def needs_worker(job: ExtractionJob) -> bool:
    return (get_settings().remote_worker_enabled and job.engine == "rule" and job.status in ACTIVE
            and bool(worker_units(job)))


def _locked(db: Session, job: ExtractionJob, wait_s: float = 20.0) -> None:
    """Ambil lease job yang sama dengan step() supaya update unit tidak saling menimpa."""
    from app.services.import_service import _acquire_lease
    deadline = time.monotonic() + wait_s
    while True:
        db.refresh(job)
        if _acquire_lease(db, job):
            return
        if time.monotonic() > deadline:
            raise Busy()
        time.sleep(0.5)


def _unlock(db: Session, job: ExtractionJob) -> None:
    from app.services.import_service import _release
    _release(job)
    flag_modified(job, "meta")
    flag_modified(job, "pages")
    db.commit()


def ocr_state(job: ExtractionJob) -> dict:
    return dict((job.meta or {}).get("ocr") or {})


def _set_ocr(job: ExtractionJob, **kv) -> dict:
    meta = dict(job.meta or {})
    o = dict(meta.get("ocr") or {})
    o.update(kv)
    meta["ocr"] = o
    job.meta = meta
    return o


def dispatch(db: Session, job: ExtractionJob) -> bool:
    """Kirim job OCR ke worker-api. Tidak melempar error ke user: kegagalan dicoba lagi lewat ensure()."""
    s = get_settings()
    if not needs_worker(job):
        return False
    try:
        _locked(db, job, wait_s=5)
    except Busy:
        return False
    run = int(ocr_state(job).get("run") or 0) + 1
    _set_ocr(job, run=run, status="dispatching", dispatched_at=_now().isoformat(), last_at=_now().isoformat(),
             message="Mengirim job OCR ke AI Worker")
    _unlock(db, job)
    ok = False
    try:
        r = httpx.post(f"{s.ai_worker_url.rstrip('/')}/v1/documents", json={"job_id": str(job.id), "run": run},
                       headers={"Authorization": f"Bearer {s.ai_worker_token.get_secret_value()}"},
                       timeout=s.ai_worker_dispatch_timeout)
        ok = r.status_code in (200, 202)
        if not ok:
            log.warning("Worker menolak job OCR %s: HTTP %s", job.id, r.status_code)
    except httpx.HTTPError as e:
        log.warning("Worker tidak bisa dihubungi untuk job OCR %s: %s", job.id, type(e).__name__)
    try:
        _locked(db, job, wait_s=5)
    except Busy:
        return ok
    if ocr_state(job).get("run") == run and ocr_state(job).get("status") == "dispatching":
        _set_ocr(job, status="queued" if ok else "dispatch_failed",
                 message=("Diterima AI Worker, menunggu giliran di antrean" if ok
                          else "AI Worker belum bisa dihubungi, dicoba lagi otomatis"))
    _unlock(db, job)
    return ok


def ensure(db: Session, job: ExtractionJob) -> None:
    """Dipanggil saat status job dibaca: kirim (ulang) job yang belum pernah terkirim, gagal terkirim, atau
    tidak ada kabar dari worker terlalu lama."""
    if not needs_worker(job):
        return
    o = ocr_state(job)
    last = o.get("last_at")
    age = (_now() - datetime.fromisoformat(last)).total_seconds() if last else None
    if age is None or (o.get("status") == "dispatch_failed" and age > RETRY_DISPATCH_SECONDS) or age > STALE_SECONDS:
        dispatch(db, job)


# ------------------------------------------------------------------ callback worker

def _job(db: Session, job_id: uuid.UUID) -> tuple[ExtractionJob, Document]:
    from fastapi import HTTPException
    job = db.get(ExtractionJob, job_id)
    doc = db.get(Document, job.document_id) if job else None
    if job is None or doc is None:
        raise HTTPException(404, detail={"code": "job_not_found", "message": "Job tidak ditemukan"})
    return job, doc


def _stale(job: ExtractionJob, run: int) -> bool:
    return job.status not in ACTIVE or int(ocr_state(job).get("run") or 0) != run


def start(db: Session, job_id: uuid.UUID, run: int, worker_id: str) -> dict | None:
    """Worker mulai: kembalikan lokasi file (URL bertanda tangan) dan halaman yang perlu di-OCR. None = basi."""
    from app.services.media_service import signed_url
    job, doc = _job(db, job_id)
    _locked(db, job)
    try:
        if _stale(job, run) or not worker_units(job):
            return None
        _set_ocr(job, status="running", worker_id=worker_id[:64], started_at=_now().isoformat(),
                 last_at=_now().isoformat(), message="AI Worker membaca halaman scan (OCR lokal)")
        pages = [{"index": u["index"], "page": (u.get("pages") or [1])[0],
                  **({"route": u["route"]} if u.get("route") else {})} for u in worker_units(job)]
        return {"mime_type": doc.mime_type, "storage_backend": doc.storage_backend,
                "url": signed_url(doc.storage_backend, doc.storage_key, None, doc.mime_type), "pages": pages}
    finally:
        _unlock(db, job)


def _continue(db: Session, job: ExtractionJob, doc: Document) -> None:
    """Jalankan deteksi soal untuk halaman yang hasil OCR-nya sudah masuk, lalu selesaikan job bila lengkap."""
    user = db.get(User, doc.owner_id)
    if user is None:
        return
    if job.target == ImportTarget.GRAMMAR:
        from app.services import grammar_import_service as gsvc
        gsvc.step(db, user, job.id)
    else:
        from app.services import import_service
        import_service.step(db, user, job.id)


OCR_PAGE_STATUSES = ("extracted", "needs_review", "blank_or_noncontent", "failed")


def compact_detail(detail: dict, max_bytes: int = 200_000) -> dict:
    """Provenance OCR per halaman yang disimpan di unit job (JSONB, tabel yang sudah ada). Dibatasi ukurannya:
    baris dipangkas lebih dulu, konflik dan garis bawah (yang dibutuhkan review) dipertahankan."""
    import json
    keep = ("route", "status", "engine", "confidence", "lines", "conflicts", "underlines", "underline_ambiguous",
            "preprocessing", "warnings", "seconds", "chars", "page")
    d = {k: detail[k] for k in keep if k in detail}
    for k in ("lines", "conflicts", "underlines", "warnings", "preprocessing"):
        if k in d and not isinstance(d[k], list):
            d.pop(k)
    while len(json.dumps(d, ensure_ascii=False)) > max_bytes and d.get("lines"):
        d["lines"] = d["lines"][: len(d["lines"]) // 2]
        d["lines_truncated"] = True
    return d


def page_result(db: Session, job_id: uuid.UUID, run: int, index: int, text: str, confidence: float | None,
                engine: str | None, error: str | None = None, detail: dict | None = None,
                status: str | None = None) -> bool | None:
    """Simpan hasil OCR satu halaman (idempotent). Mengembalikan cancel flag, atau None bila run basi."""
    job, doc = _job(db, job_id)
    _locked(db, job)
    try:
        if _stale(job, run):
            return None
        units = list(job.pages or [])
        u = next((x for x in units if x.get("index") == index), None)
        if u is not None and u.get("status") == "pending" and not u.get("ocr_done"):
            page = (u.get("pages") or [1])[0]
            if error:
                u["status"], u["error"] = "failed", error[:300]
            else:
                from app.services.local_ocr import normalize_ocr_text
                text = normalize_ocr_text(text)
                u["text"] = f"[[HALAMAN {page}]]\n{text}"[:20000] if text.strip() else ""
                u["ocr_confidence"] = round(confidence, 3) if confidence is not None else None
                if detail is not None:
                    u["ocr_detail"] = compact_detail(detail)
                    spans = u["ocr_detail"].get("underlines") or []
                    u["underline"] = {"method": (spans[0].get("method") if spans else "scan_line_geometry"),
                                      "count": len(spans),
                                      "ambiguous": ["garis tidak pasti"] if detail.get("underline_ambiguous") else []}
                if status in OCR_PAGE_STATUSES:
                    u["ocr_status"] = status
            u["ocr_engine"] = (engine or "")[:64] or None
            u["ocr_done"] = True
            u["method"] = "local_ocr"
            job.pages = units
            if engine:
                job.ocr_engine = f"ai-worker:{engine}"[:64]
        left = len(worker_units(job))
        _set_ocr(job, last_at=_now().isoformat(), status="running" if left else "done",
                 message=f"AI Worker: {left} halaman scan tersisa" if left else "OCR AI Worker selesai")
    finally:
        _unlock(db, job)
    _continue(db, job, doc)
    db.refresh(job)
    return job.status == JobStatus.CANCELLED


def failed(db: Session, job_id: uuid.UUID, run: int, message: str, fatal: bool) -> bool:
    """Worker gagal untuk semua halaman yang tersisa (mis. Tesseract/jpn tidak terpasang, file tidak bisa dibuka)."""
    job, doc = _job(db, job_id)
    _locked(db, job)
    finish = False
    try:
        if _stale(job, run):
            return False
        units = list(job.pages or [])
        for u in units:
            if u.get("kind") == "scan" and u.get("method") == "local_ocr" and u.get("status") == "pending" \
                    and not u.get("ocr_done"):
                u["status"], u["error"], u["ocr_done"] = "failed", message[:300], True
        job.pages = units
        _set_ocr(job, status="failed", last_at=_now().isoformat(), message=message[:300], fatal=fatal)
        meta = dict(job.meta or {})
        meta["last_error_code"] = "ocr_unavailable" if fatal else "ocr_failed"
        job.meta = meta
        if all(u.get("status") in ("failed", "skipped") for u in units):
            job.status, job.error_message, job.finished_at = JobStatus.FAILED, message[:500], _now()
            doc.status = DocumentStatus.FAILED
        else:
            finish = True
    finally:
        _unlock(db, job)
    if finish:
        _continue(db, job, doc)
    return True
