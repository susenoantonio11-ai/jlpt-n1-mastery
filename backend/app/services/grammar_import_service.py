"""Import dokumen grammar: upload -> ekstraksi teks/OCR -> deteksi pola (tahap 1) -> klasifikasi level ->
pengayaan AI (tahap 2) -> review -> masuk Grammar Library per level.

Memakai ulang pipeline import soal: dokumen (documents), unit halaman/potongan (document_reader),
job serverless yang dijalankan klien lewat /step, lease, dan OCR lewat AI vision.

Urutan sumber level (tidak ada level 'resmi'):
1. document: dokumen menyebut levelnya secara eksplisit (judul "N2文法", label "JLPT N3").
2. library: pola yang sama sudah ada di library (levelnya sendiri perkiraan).
3. ai: perkiraan AI dengan confidence. Di bawah 0.75 ditandai Needs Review.
Bila dokumen dan library berbeda, kandidat ditandai Needs Review dengan catatan.
"""
import logging
import re
import time
import uuid
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.ai.grammar_study import (
    ENRICH_BATCH, ENRICH_SYSTEM, EXTRACT_SYSTEM, GRAMMAR_ENRICH_VERSION, GRAMMAR_EXTRACT_VERSION, GrammarEnrichment,
    GrammarExtraction, enrich_prompt, extract_prompt_scan, extract_prompt_text,
)
from app.ai.providers import Attachment, LLMProviderError, get_provider
from app.ai.metering import ai_context
from app.core.config import get_settings
from app.models import Document, ExtractedGrammar, ExtractionJob, GrammarPattern, User
from app.models.enums import (
    ContentOrigin, DocumentStatus, GrammarLevelSource, ImportTarget, JobStatus, ReviewStatus, VerificationStatus,
)
from app.schemas.grammar import (
    ApproveItem, CandidateOut, CandidatePatchIn, GrammarApproveOut, GrammarDraft, GrammarJobOut,
)
from app.services import audit, grammar_service
from app.services.document_reader import MIME_BY_EXT, DocumentReadError, page_pdf_bytes, read_units
from app.services.grammar_norm import display, normalize
from app.services.grammar_rule_extractor import extract as rule_extract
from app.services.import_service import (
    _acquire_lease, _load_bytes, _release, own_document, own_job, waiting_for_worker,
)
from app.services.local_ocr import LocalOcrError

log = logging.getLogger("app.grammar_import")
STEP_TIME_BUDGET_S = 150
REVIEW_THRESHOLD = 0.75
LIBRARY_CONFIDENCE = 0.85
DOCUMENT_CONFIDENCE = 0.95
MIN_PATTERN_CONFIDENCE = 0.3
GACTIVE = {JobStatus.QUEUED, JobStatus.EXTRACTING, JobStatus.DETECTING, JobStatus.STRUCTURING, JobStatus.ENRICHING}
JP = re.compile(r"[぀-ヿ㐀-鿿]")
HISTORY = {
    JobStatus.QUEUED: "uploaded", JobStatus.EXTRACTING: "processing", JobStatus.DETECTING: "processing",
    JobStatus.STRUCTURING: "processing", JobStatus.ENRICHING: "processing", JobStatus.AWAITING_REVIEW: "review_required",
    JobStatus.COMPLETED: "completed", JobStatus.FAILED: "failed", JobStatus.CANCELLED: "failed",
}


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _job(db: Session, user: User, job_id: uuid.UUID) -> tuple[ExtractionJob, Document]:
    return own_job(db, user, job_id, ImportTarget.GRAMMAR)


# ------------------------------------------------------------------ start

def start(db: Session, user: User, doc_id: uuid.UUID, *, ai_consent: bool, vision: bool = False,
          force: bool = False) -> tuple[ExtractionJob, bool]:
    """Mulai import grammar. Dokumen yang sudah pernah diproses tidak diproses ulang (kecuali force):
    job lama dikembalikan supaya hasilnya bisa dibuka lagi dan isinya tidak masuk dua kali."""
    doc = own_document(db, user, doc_id)
    prev = db.scalar(select(ExtractionJob).where(ExtractionJob.document_id == doc.id, ExtractionJob.target == ImportTarget.GRAMMAR)
                     .order_by(ExtractionJob.created_at.desc()).limit(1))
    if prev is not None and prev.status in GACTIVE:
        return prev, True
    if prev is not None and prev.status in (JobStatus.AWAITING_REVIEW, JobStatus.COMPLETED) and not force:
        return prev, True
    s = get_settings()
    engine = "ai" if s.resolved_ai_provider != "none" else "rule"
    if engine == "ai" and not ai_consent:
        raise _err(422, "ai_consent_required", "Setujui pengiriman isi dokumen ke layanan AI untuk mendeteksi pola grammar")
    data = _load_bytes(doc)
    try:
        units, page_count, warnings = read_units(data, doc.mime_type, s.max_pages_per_document,
                                                 force_scan=vision and engine == "ai")
    except DocumentReadError as e:
        raise _err(422, "unreadable", str(e)) from e
    if not units:
        raise _err(422, "empty_document", "Tidak ada teks yang bisa dibaca dari dokumen ini")
    ocr_engine = None
    if engine == "rule":
        from app.services.import_service import prepare_local_ocr
        ocr_engine = prepare_local_ocr(units, warnings)
        warnings.append("Mode tanpa AI: hanya baris yang diawali ～ dikenali sebagai pola. Level dan isi wajib dicek.")
    doc.page_count = page_count
    doc.rights_confirmed = True
    doc.status = DocumentStatus.PROCESSING
    prov = get_provider() if engine == "ai" else None
    job = ExtractionJob(
        document_id=doc.id, target=ImportTarget.GRAMMAR, status=JobStatus.EXTRACTING, engine=engine, cursor=0,
        pages=[u.to_dict() for u in units], meta={"warnings": warnings, "ignored": []},
        raw_text="\n\n".join(u.text for u in units if u.kind == "text")[:500_000],
        ocr_engine=("llm_vision" if prov else ocr_engine), llm_provider=prov.name if prov else None,
        llm_model=prov.model if prov else None, prompt_version=GRAMMAR_EXTRACT_VERSION if prov else "grammar-rule-v1",
        started_at=datetime.now(UTC),
    )
    db.add(job)
    db.flush()
    audit.record(db, "grammar_import.started", user.id, "extraction_job", str(job.id), meta={"engine": engine, "units": len(units)})
    return job, False


# ------------------------------------------------------------------ step

def step(db: Session, user: User, job_id: uuid.UUID) -> ExtractionJob:
    job, doc = _job(db, user, job_id)
    if job.status not in GACTIVE:
        return job
    if not _acquire_lease(db, job):
        return job
    started = time.monotonic()
    units = list(job.pages or [])
    meta = dict(job.meta or {})
    meta.pop("retry_after_seconds", None)
    meta.pop("last_error_code", None)
    data: bytes | None = None
    seq = db.scalar(select(func.max(ExtractedGrammar.sequence_no)).where(ExtractedGrammar.job_id == job.id)) or 0
    stop = False
    try:
        for u in units:
            if u["status"] != "pending":
                continue
            if waiting_for_worker(job, u):
                continue  # hasil OCR dari AI Worker belum masuk
            if time.monotonic() - started > STEP_TIME_BUDGET_S:
                stop = True
                break
            job.status = JobStatus.STRUCTURING if u["kind"] == "text" else JobStatus.EXTRACTING
            try:
                if u["kind"] == "scan" and data is None and not u.get("ocr_done"):
                    data = _load_bytes(doc)
                with ai_context(user_id=user.id, purpose="grammar_extract"):
                    res = _process_unit(job, doc, u, data)
            except LLMProviderError as e:
                if _handle_llm_error(job, meta, e, u):
                    stop = True
                    break
                continue
            except LocalOcrError as e:
                u["status"], u["error"] = "failed", str(e)
                meta["last_error_code"] = "ocr_unavailable" if e.fatal else "ocr_failed"
                if e.fatal:
                    job.status = JobStatus.FAILED
                    job.error_message = str(e)
                    break
                continue
            except Exception as e:  # noqa: BLE001 - satu unit rusak tidak boleh menggagalkan semua
                log.exception("unit grammar %s gagal: %s", u["index"], e)
                u["status"], u["error"] = "failed", "Bagian ini gagal diproses"
                continue
            if u["kind"] == "scan" and res.transcribed_text:
                u["text"] = res.transcribed_text[:20000]
            seq, n = _store_patterns(db, user, job, u, res, seq)
            ign = meta.get("ignored", [])
            meta["ignored"] = (ign + [i.model_dump() for i in res.ignored])[:40]
            u["status"], u["questions"], u["error"] = "done", n, None
            job.error_message = None
            _save_progress(db, job, units, meta)
        if job.status != JobStatus.FAILED and not stop and all(x["status"] != "pending" for x in units):
            with ai_context(user_id=user.id, purpose="grammar_enrich"):
                stop = _enrich(db, user, job, meta, started)
            if not stop and job.status != JobStatus.FAILED:
                _finalize(db, job, doc)
        if job.status == JobStatus.FAILED:
            job.finished_at = datetime.now(UTC)
            doc.status = DocumentStatus.FAILED
        job.pages = units
        flag_modified(job, "pages")
        job.meta = meta
        _set_progress(db, job, units)
    finally:
        _release(job)
        flag_modified(job, "meta")
        db.commit()
    return job


def _handle_llm_error(job: ExtractionJob, meta: dict, e: LLMProviderError, u: dict | None) -> bool:
    """True = hentikan langkah ini (tunggu/klien mencoba lagi)."""
    meta["last_error_code"] = e.code
    if e.retryable:
        meta["retry_after_seconds"] = 30 if e.code == "ai_rate_limited" else 10
        job.error_message = e.message
        return True
    if u is not None:
        u["status"], u["error"] = "failed", e.message
    if e.code in ("ai_auth", "ai_model", "ai_not_configured"):
        job.status = JobStatus.FAILED
        job.error_message = e.message
        return True
    return False


def _save_progress(db: Session, job: ExtractionJob, units: list[dict], meta: dict) -> None:
    job.pages = units
    flag_modified(job, "pages")
    job.meta = {**meta, "lease_until": (job.meta or {}).get("lease_until"), "lease_token": (job.meta or {}).get("lease_token")}
    _set_progress(db, job, units)
    db.commit()


def _set_progress(db: Session, job: ExtractionJob, units: list[dict]) -> None:
    if job.status in (JobStatus.AWAITING_REVIEW, JobStatus.COMPLETED):
        job.progress_pct = 100
        return
    done = sum(1 for x in units if x["status"] != "pending")
    total = db.scalar(select(func.count()).select_from(ExtractedGrammar).where(ExtractedGrammar.job_id == job.id)) or 0
    enriched = db.scalar(select(func.count()).select_from(ExtractedGrammar).where(
        ExtractedGrammar.job_id == job.id, ExtractedGrammar.enrich_status != "pending")) or 0
    pct = 70 * done / max(1, len(units)) + (30 * enriched / total if total else 0)
    job.progress_pct = min(99, int(pct))


def _process_unit(job: ExtractionJob, doc: Document, u: dict, data: bytes | None) -> GrammarExtraction:
    if job.engine == "rule":
        if u["kind"] == "scan":
            from app.services.import_service import ocr_unit
            ocr_unit(doc, u, data)  # OCR lokal (Tesseract di server), teks disimpan di unit
        return rule_extract(u["text"], page=u["pages"][0] if len(u["pages"]) == 1 else None)
    hint = f"halaman {', '.join(map(str, u['pages']))}" if u["pages"] else "dokumen"
    prov = get_provider()
    if u["kind"] == "text":
        res, _ = prov.generate_structured(system=EXTRACT_SYSTEM, user_content=extract_prompt_text(u["text"], hint),
                                          schema=GrammarExtraction, prompt_version=GRAMMAR_EXTRACT_VERSION)
        return res
    if doc.mime_type == MIME_BY_EXT["pdf"]:
        att = Attachment("application/pdf", page_pdf_bytes(data, u["pages"][0]))
    else:
        att = Attachment(doc.mime_type, data)
    res, _ = prov.generate_structured(system=EXTRACT_SYSTEM, user_content=extract_prompt_scan(hint), schema=GrammarExtraction,
                                      prompt_version=GRAMMAR_EXTRACT_VERSION, attachments=[att])
    return res


def classify(db: Session, user: User, pattern: str, fp: dict) -> tuple[int | None, GrammarLevelSource | None, float | None, bool, str | None]:
    lib = grammar_service.find_duplicate(db, user, pattern)
    doc_lv = fp.get("level_in_document") or 0
    ai_lv = fp.get("predicted_level") or 0
    if 1 <= doc_lv <= 5:
        if lib is not None and lib.jlpt_level != doc_lv:
            return doc_lv, GrammarLevelSource.DOCUMENT, DOCUMENT_CONFIDENCE, True, (
                f"Dokumen menyebut N{doc_lv}, library mencatat {lib.pattern} di N{lib.jlpt_level}. Pilih salah satu.")
        return doc_lv, GrammarLevelSource.DOCUMENT, DOCUMENT_CONFIDENCE, False, (
            f"Level dari dokumen: “{(fp.get('level_evidence') or '')[:80]}”" if fp.get("level_evidence") else None)
    if lib is not None:
        return lib.jlpt_level, GrammarLevelSource.LIBRARY, LIBRARY_CONFIDENCE, lib.level_needs_review, (
            f"Sama dengan {lib.pattern} di library (level library juga perkiraan)")
    if 1 <= ai_lv <= 5:
        conf = max(0.0, min(1.0, float(fp.get("level_confidence") or 0)))
        return ai_lv, GrammarLevelSource.AI, conf, conf < REVIEW_THRESHOLD, (
            "Perkiraan AI dengan keyakinan rendah. Periksa levelnya." if conf < REVIEW_THRESHOLD else "Perkiraan AI")
    return None, None, None, True, "Level belum diketahui. Pilih level sebelum import."


def _excerpt(text: str, pattern: str) -> str:
    core = re.sub(r"[～〜~]", "", pattern)[:12]
    i = text.find(core) if text and core else -1
    if i >= 0:
        # Mulai dari awal baris supaya potongan tidak terpotong di tengah kata
        line_start = text.rfind("\n", 0, i) + 1
        start = line_start if i - line_start <= 200 else max(0, i - 120)
        return re.sub(r"\[\[HALAMAN \d+\]\]\n?", "", text[start: i + len(core) + 280]).strip()
    return pattern


def _store_patterns(db: Session, user: User, job: ExtractionJob, u: dict, res: GrammarExtraction, seq: int) -> tuple[int, int]:
    n = 0
    for fp in res.patterns:
        pat = display(fp.pattern)
        norm = normalize(pat)
        if not norm or not JP.search(norm):
            continue
        if fp.confidence < MIN_PATTERN_CONFIDENCE:
            continue
        page = fp.page or (u["pages"][0] if len(u["pages"]) == 1 else None)
        d = fp.model_dump()
        d["pattern"] = pat
        d["pages"] = [page] if page else []
        existing = db.scalar(select(ExtractedGrammar).where(ExtractedGrammar.job_id == job.id, ExtractedGrammar.normalized == norm))
        if existing is not None:
            # Pola yang sama muncul lagi di dokumen: gabungkan contoh dan halaman, bukan kandidat baru
            cur = dict(existing.detected)
            have = {x["ja"] for x in cur.get("examples", [])}
            cur["examples"] = cur.get("examples", []) + [x for x in d["examples"] if x["ja"] not in have]
            if page and page not in cur.get("pages", []):
                cur["pages"] = cur.get("pages", []) + [page]
            for k in ("meaning_source", "explanation_source", "formation_source"):
                if not cur.get(k) and d.get(k):
                    cur[k] = d[k]
            existing.detected = cur
            continue
        level, src, conf, needs, note = classify(db, user, pat, d)
        d["_level_note"] = note
        d["_model"] = job.llm_model
        seq += 1
        n += 1
        db.add(ExtractedGrammar(
            job_id=job.id, sequence_no=seq, page_number=page, section=(fp.section or None) and fp.section[:200],
            source_excerpt=_excerpt(u.get("text", ""), pat)[:2000], normalized=norm, detected=d,
            enrich_status="pending" if job.engine == "ai" else "skipped", confidence=max(0.0, min(1.0, fp.confidence)),
            level=level, level_source=src, level_confidence=conf, level_needs_review=needs))
        db.flush()
    return seq, n


def _enrich(db: Session, user: User, job: ExtractionJob, meta: dict, started: float) -> bool:
    """Tahap 2: lengkapi kandidat per batch. True = berhenti (waktu habis/rate limit)."""
    if job.engine != "ai":
        return False
    prov = get_provider()
    while True:
        batch = list(db.scalars(select(ExtractedGrammar).where(ExtractedGrammar.job_id == job.id,
                                                              ExtractedGrammar.enrich_status == "pending")
                                .order_by(ExtractedGrammar.sequence_no).limit(ENRICH_BATCH)))
        if not batch:
            return False
        if time.monotonic() - started > STEP_TIME_BUDGET_S:
            return True
        job.status = JobStatus.ENRICHING
        items = [{"key": c.detected["pattern"], **{k: c.detected.get(k) for k in (
            "reading", "meaning_source", "explanation_source", "formation_source", "examples")}} for c in batch]
        try:
            res, _ = prov.generate_structured(system=ENRICH_SYSTEM, user_content=enrich_prompt(items), schema=GrammarEnrichment,
                                              prompt_version=GRAMMAR_ENRICH_VERSION)
        except LLMProviderError as e:
            if _handle_llm_error(job, meta, e, None) and job.status != JobStatus.FAILED:
                return True  # rate limit/sementara: coba lagi di langkah berikutnya
            # Gagal permanen: kandidat tetap bisa direview dengan isi dari dokumen
            config_err = job.status == JobStatus.FAILED
            job.status, job.error_message = JobStatus.ENRICHING, None
            targets = batch if not config_err else list(db.scalars(select(ExtractedGrammar).where(
                ExtractedGrammar.job_id == job.id, ExtractedGrammar.enrich_status == "pending")))
            for c in targets:
                c.enrich_status = "failed"
            meta["warnings"] = list(dict.fromkeys(meta.get("warnings", []) + [
                f"Pengayaan AI gagal untuk sebagian pola ({e.message}). Isi dari dokumen tetap bisa direview."]))
            db.commit()
            continue
        by_key = {normalize(i.key): i for i in res.items}
        for c in batch:
            item = by_key.get(c.normalized)
            if item is None:
                c.enrich_status = "failed"
                continue
            c.enrichment = item.model_dump()
            c.enrich_status = "done"
            if c.level is None and 1 <= item.predicted_level <= 5:
                conf = max(0.0, min(1.0, item.level_confidence))
                c.level, c.level_source, c.level_confidence = item.predicted_level, GrammarLevelSource.AI, conf
                c.level_needs_review = conf < REVIEW_THRESHOLD
                d = dict(c.detected)
                d["_level_note"] = "Perkiraan AI" if conf >= REVIEW_THRESHOLD else "Perkiraan AI dengan keyakinan rendah. Periksa levelnya."
                c.detected = d
        _save_progress(db, job, list(job.pages or []), meta)


def _finalize(db: Session, job: ExtractionJob, doc: Document) -> None:
    n = db.scalar(select(func.count()).select_from(ExtractedGrammar).where(ExtractedGrammar.job_id == job.id)) or 0
    job.progress_pct = 100
    job.finished_at = datetime.now(UTC)
    doc.status = DocumentStatus.PROCESSED
    if n == 0:
        job.status = JobStatus.COMPLETED
        meta = dict(job.meta or {})
        meta["warnings"] = meta.get("warnings", []) + ["Tidak ada pola grammar yang terdeteksi di dokumen ini."]
        job.meta = meta
    else:
        job.status = JobStatus.AWAITING_REVIEW


def cancel(db: Session, user: User, job_id: uuid.UUID) -> ExtractionJob:
    job, doc = _job(db, user, job_id)
    if job.status in GACTIVE:
        job.status = JobStatus.CANCELLED
        job.finished_at = datetime.now(UTC)
        doc.status = DocumentStatus.UPLOADED
    return job


# ------------------------------------------------------------------ ringkasan & riwayat

def _counts(db: Session, job_ids: list[uuid.UUID]) -> dict[uuid.UUID, dict[str, int]]:
    out: dict[uuid.UUID, dict[str, int]] = {}
    if not job_ids:
        return out
    rows = db.execute(select(ExtractedGrammar.job_id, ExtractedGrammar.review_status, ExtractedGrammar.action, func.count())
                      .where(ExtractedGrammar.job_id.in_(job_ids))
                      .group_by(ExtractedGrammar.job_id, ExtractedGrammar.review_status, ExtractedGrammar.action)).all()
    for jid, st, action, n in rows:
        c = out.setdefault(jid, {"extracted": 0, "approved": 0, "imported": 0, "rejected": 0, "pending": 0})
        c["extracted"] += n
        if st == ReviewStatus.APPROVED:
            c["approved"] += n
            if action == "create":
                c["imported"] += n
        elif st == ReviewStatus.REJECTED:
            c["rejected"] += n
        else:
            c["pending"] += n
    return out


def job_out(job: ExtractionJob, doc: Document, counts: dict[str, int] | None, reused: bool = False) -> GrammarJobOut:
    c = counts or {"extracted": 0, "approved": 0, "imported": 0, "rejected": 0, "pending": 0}
    units = list(job.pages or [])
    meta = job.meta or {}
    errors = [f"Hal. {', '.join(map(str, u['pages'])) or '-'}: {u['error']}" for u in units
              if u.get("status") in ("failed", "skipped") and u.get("error")]
    if job.error_message:
        errors.append(job.error_message)
    return GrammarJobOut(
        id=job.id, document_id=doc.id, document_filename=doc.original_filename, status=job.status,
        history_status=HISTORY.get(job.status, "processing"), progress_pct=job.progress_pct, engine=job.engine,
        total_units=len(units), done_units=sum(1 for u in units if u["status"] != "pending"),
        failed_units=sum(1 for u in units if u["status"] == "failed"), errors=errors[:20],
        warnings=meta.get("warnings", []), llm_provider=job.llm_provider, llm_model=job.llm_model,
        created_at=job.created_at, finished_at=job.finished_at, retry_after_seconds=meta.get("retry_after_seconds"),
        last_error_code=meta.get("last_error_code"), reused=reused, ignored_examples=meta.get("ignored", [])[:15], **c)


def get_job(db: Session, user: User, job_id: uuid.UUID, reused: bool = False) -> GrammarJobOut:
    job, doc = _job(db, user, job_id)
    return job_out(job, doc, _counts(db, [job.id]).get(job.id), reused)


def history(db: Session, user: User) -> list[GrammarJobOut]:
    rows = db.execute(select(ExtractionJob, Document).join(Document, Document.id == ExtractionJob.document_id)
                      .where(Document.owner_id == user.id, ExtractionJob.target == ImportTarget.GRAMMAR)
                      .order_by(ExtractionJob.created_at.desc()).limit(100)).all()
    counts = _counts(db, [j.id for j, _ in rows])
    return [job_out(j, d, counts.get(j.id)) for j, d in rows]


# ------------------------------------------------------------------ review

def _auto(c: ExtractedGrammar, engine: str) -> tuple[GrammarDraft, dict[str, str]]:
    return grammar_service.draft_from(c.detected, c.enrichment, engine)


def current(c: ExtractedGrammar, engine: str) -> tuple[GrammarDraft, dict[str, str]]:
    auto, origin = _auto(c, engine)
    if not c.edited:
        return auto, origin
    draft = GrammarDraft.model_validate(c.edited)
    return draft, grammar_service.origins_for(draft, None, base=origin, auto=auto)


def _suggest(dup: GrammarPattern | None, user: User, draft: GrammarDraft) -> str:
    if dup is None:
        return "create"
    have = {x.get("ja") for x in (dup.examples or [])}
    if any(x.ja not in have for x in draft.examples):
        return "add_examples"
    return "add_source"


def candidate_out(db: Session, user: User, c: ExtractedGrammar, engine: str) -> CandidateOut:
    draft, origin = current(c, engine)
    dup = grammar_service.find_duplicate(db, user, draft.pattern) if c.review_status == ReviewStatus.PENDING else None
    if c.review_status != ReviewStatus.PENDING and c.grammar_id:
        dup = None
    d = c.detected
    status = "new" if dup is None else ("duplicate_own" if dup.owner_id == user.id else "duplicate_system")
    return CandidateOut(
        id=c.id, sequence_no=c.sequence_no, page=c.page_number, pages=d.get("pages", []), section=c.section,
        source_excerpt=c.source_excerpt, draft=draft, field_origin=origin,
        from_document={"meaning": d.get("meaning_source") or "", "explanation": d.get("explanation_source") or "",
                       "formation": d.get("formation_source") or "", "examples": d.get("examples", []),
                       "level_evidence": d.get("level_evidence") or ""},
        confidence=c.confidence, level=c.level, level_source=c.level_source, level_confidence=c.level_confidence,
        level_needs_review=c.level_needs_review, level_note=d.get("_level_note"), enrich_status=c.enrich_status,
        duplicate_status=status, duplicate_id=dup.id if dup else None, duplicate_pattern=dup.pattern if dup else None,
        suggested_action=_suggest(dup, user, draft), review_status=c.review_status, action=c.action,
        grammar_id=c.grammar_id, edited=c.edited is not None)


def candidates(db: Session, user: User, job_id: uuid.UUID) -> list[CandidateOut]:
    job, _ = _job(db, user, job_id)
    rows = db.scalars(select(ExtractedGrammar).where(ExtractedGrammar.job_id == job.id).order_by(ExtractedGrammar.sequence_no))
    return [candidate_out(db, user, c, job.engine) for c in rows]


def _own_candidate(db: Session, user: User, cid: uuid.UUID) -> tuple[ExtractedGrammar, ExtractionJob, Document]:
    row = db.execute(select(ExtractedGrammar, ExtractionJob, Document)
                     .join(ExtractionJob, ExtractionJob.id == ExtractedGrammar.job_id)
                     .join(Document, Document.id == ExtractionJob.document_id)
                     .where(ExtractedGrammar.id == cid, Document.owner_id == user.id)).first()
    if row is None:
        raise _err(404, "not_found", "Kandidat grammar tidak ditemukan")
    return row[0], row[1], row[2]


def patch_candidate(db: Session, user: User, cid: uuid.UUID, body: CandidatePatchIn) -> CandidateOut:
    c, job, _ = _own_candidate(db, user, cid)
    if c.review_status != ReviewStatus.PENDING:
        raise _err(409, "already_reviewed", "Kandidat ini sudah diproses. Edit dari Grammar Library.")
    if body.draft is not None:
        if not normalize(body.draft.pattern):
            raise _err(422, "invalid_pattern", "Pola tidak boleh kosong")
        c.edited = body.draft.model_dump(mode="json")
    if body.level is not None:
        c.level, c.level_source, c.level_confidence, c.level_needs_review = body.level, GrammarLevelSource.USER, None, False
        d = dict(c.detected)
        d["_level_note"] = "Level ditetapkan olehmu"
        c.detected = d
    db.flush()
    return candidate_out(db, user, c, job.engine)


def _source_entry(c: ExtractedGrammar, doc: Document) -> dict:
    return {"document_id": str(doc.id), "filename": doc.original_filename, "page": c.page_number,
            "section": c.section, "excerpt": (c.source_excerpt or "")[:300]}


def _add_source(sources: list, entry: dict) -> tuple[list, bool]:
    if any(s.get("document_id") == entry["document_id"] and s.get("page") == entry["page"] for s in sources):
        return sources, False
    return sources + [entry], True


def approve(db: Session, user: User, items: list[ApproveItem]) -> GrammarApproveOut:
    out = GrammarApproveOut(created=0, updated=0, examples_added=0, sources_added=0, skipped=[], grammar_ids=[])
    for it in items:
        c, job, doc = _own_candidate(db, user, it.id)
        if c.review_status != ReviewStatus.PENDING:
            out.skipped.append({"id": str(c.id), "reason": "Sudah diproses sebelumnya"})
            continue
        draft, origin = current(c, job.engine)
        dup = grammar_service.find_duplicate(db, user, draft.pattern)
        action = it.action or _suggest(dup, user, draft)
        src = _source_entry(c, doc)
        if action == "skip":
            c.review_status, c.action, c.reviewed_at = ReviewStatus.REJECTED, "skip", datetime.now(UTC)
            _maybe_complete(db, job)
            continue
        if action == "create":
            if dup is not None:
                out.skipped.append({"id": str(c.id), "reason": f"{dup.pattern} sudah ada di library. Pilih Update atau Tambah contoh."})
                continue
            if c.level is None:
                out.skipped.append({"id": str(c.id), "reason": f"Tentukan level {draft.pattern} dulu"})
                continue
            g = GrammarPattern(
                owner_id=user.id, jlpt_level=c.level, level_source=c.level_source or GrammarLevelSource.USER,
                level_confidence=c.level_confidence, level_needs_review=c.level_needs_review,
                origin=ContentOrigin.AI_GENERATED if c.enrichment else ContentOrigin.SOURCE,
                verification_status=VerificationStatus.NEEDS_REVIEW, source_document_id=doc.id, sources=[src],
                meaning_id="", formation="", reading="")
            grammar_service.apply_draft(g, draft)
            g.field_origin = origin
            db.add(g)
            db.flush()
            out.created += 1
        else:
            if dup is None:
                out.skipped.append({"id": str(c.id), "reason": f"{draft.pattern} belum ada di library. Pilih Buat baru."})
                continue
            g = dup
            own = g.owner_id == user.id
            if action == "update":
                if not own:
                    out.skipped.append({"id": str(c.id), "reason": "Pola contoh sistem tidak bisa diupdate. Pilih Tambah contoh."})
                    continue
                _update_from(g, draft, origin, c)
                out.updated += 1
            added = _merge_examples_and_source(db, user, g, draft, src, own, with_examples=action in ("update", "add_examples"))
            out.examples_added += added[0]
            out.sources_added += int(added[1])
        c.review_status, c.action, c.reviewed_at, c.grammar_id = ReviewStatus.APPROVED, action, datetime.now(UTC), g.id
        out.grammar_ids.append(g.id)
        _maybe_complete(db, job)
    if out.grammar_ids:
        audit.record(db, "grammar_import.approved", user.id, "extraction_job", None,
                     meta={"created": out.created, "updated": out.updated, "examples": out.examples_added})
    return out


def _update_from(g: GrammarPattern, draft: GrammarDraft, origin: dict[str, str], c: ExtractedGrammar) -> None:
    """Perbarui pola milik user dari kandidat. Isi yang ditulis user sendiri tidak ditimpa."""
    fo = dict(g.field_origin or {})
    from app.schemas.grammar import DRAFT_TEXT_FIELDS
    for field in DRAFT_TEXT_FIELDS:
        new = getattr(draft, field)
        if not new or fo.get(field) == "user":
            continue
        setattr(g, field, new)
        fo[field] = origin.get(field, "ai_generated")
    if draft.similar and fo.get("similar") != "user":
        g.similar = [s.model_dump() for s in draft.similar]
        fo["similar"] = origin.get("similar", "ai_generated")
    g.field_origin = fo
    if c.level is not None and c.level_source in (GrammarLevelSource.DOCUMENT, GrammarLevelSource.USER):
        g.jlpt_level, g.level_source = c.level, c.level_source
        g.level_confidence, g.level_needs_review = c.level_confidence, c.level_needs_review


def _merge_examples_and_source(db: Session, user: User, g: GrammarPattern, draft: GrammarDraft, src: dict, own: bool,
                               with_examples: bool) -> tuple[int, bool]:
    state = None if own else grammar_service._state(db, user, g.id, create=True)
    have = {x.get("ja") for x in (g.examples or [])} | {x.get("ja") for x in ((state.extra_examples if state else []) or [])}
    new_ex = grammar_service.store_examples([x for x in draft.examples if x.ja not in have]) if with_examples else []
    if own:
        g.examples = list(g.examples or []) + new_ex
        g.sources, added = _add_source(list(g.sources or []), src)
    else:
        state.extra_examples = list(state.extra_examples or []) + new_ex
        state.extra_sources, added = _add_source(list(state.extra_sources or []), src)
    return len(new_ex), added


def reject(db: Session, user: User, ids: list[uuid.UUID]) -> int:
    n = 0
    for cid in ids:
        c, job, _ = _own_candidate(db, user, cid)
        if c.review_status == ReviewStatus.PENDING:
            c.review_status, c.action, c.reviewed_at = ReviewStatus.REJECTED, "skip", datetime.now(UTC)
            n += 1
            _maybe_complete(db, job)
    return n


def _maybe_complete(db: Session, job: ExtractionJob) -> None:
    db.flush()
    if job.status != JobStatus.AWAITING_REVIEW:
        return
    pending = db.scalar(select(func.count()).select_from(ExtractedGrammar).where(
        ExtractedGrammar.job_id == job.id, ExtractedGrammar.review_status == ReviewStatus.PENDING))
    if pending == 0:
        job.status = JobStatus.COMPLETED
