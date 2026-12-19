"""Pipeline import dokumen: upload -> ekstraksi -> deteksi/strukturisasi AI -> review manusia -> bank soal.

Desain untuk serverless (Vercel Function, tanpa disk permanen dan tanpa worker):
- Pekerjaan dipecah menjadi unit (halaman/potongan teks). Klien memanggil POST /imports/jobs/{id}/step
  berulang kali. Setiap panggilan memproses unit sebanyak mungkin dalam anggaran waktu, menyimpan hasil,
  lalu kembali. Bila tab ditutup, job berhenti dan bisa dilanjutkan kapan saja.
- Lease sederhana di job.meta mencegah dua panggilan memproses job yang sama bersamaan.
- Batas pemakaian AI (429) tidak menggagalkan job: unit tetap pending dan klien diminta menunggu.
"""
import logging
import re
import time
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.ai.extraction import (
    PROMPT_VERSION, SYSTEM_PROMPT, DetectedQuestion, ExtractionResult, user_prompt_for_scan, user_prompt_for_text,
)
from app.ai.providers import Attachment, LLMProviderError, get_provider
from app.ai.metering import ai_context
from app.core.config import get_settings
from app.models import (
    CollectionContext, Document, ExtractedQuestion, ExtractionJob, MediaFolder, Question, QuestionExplanation, QuestionOption,
    StudyCard, User,
)
from app.models.enums import (
    AnswerOrigin, ContentOrigin, DocumentStatus, ExplanationKind, ImportTarget, JobStatus, ReviewStatus, SourceType,
    StudyCardKind, VerificationStatus,
)
from app.schemas.imports import (
    ApproveOut, CandidateData, CandidateOut, DocumentOut, ImportConfig, ImportSummary, JobBrief, JobOut, UnitOut,
)
from app.schemas.questions import QuestionIn
from app.services import audit, question_service
from app.services.document_reader import (
    ALLOWED_EXT, MIME_BY_EXT, DocumentReadError, Unit, ext_of, page_pdf_bytes, read_units, sniff_mime,
)
from app.services.rule_extractor import extract_with_state as rule_extract_state
from app.services.figures import FigureError, crop_png
from app.services.local_ocr import LOW_CONFIDENCE as LOW_OCR_CONFIDENCE, LocalOcrError
from app.services.storage import StorageError, get_storage, media_prefix, sha256, tmp_cache_path, user_prefix

log = logging.getLogger("app.imports")
STEP_TIME_BUDGET_S = 150  # jangan mulai unit baru setelah ini (maxDuration function 300 dtk)
LEASE_S = 280
ACTIVE = {JobStatus.QUEUED, JobStatus.EXTRACTING, JobStatus.DETECTING, JobStatus.STRUCTURING}
AI_NOTICE = {
    "gemini": ("Teks dan gambar dokumen dikirim ke Google Gemini API untuk diekstrak. Pada free tier, Google "
               "dapat memakai data ini untuk meningkatkan produknya. Jangan upload dokumen berisi data pribadi."),
    "anthropic": "Teks dan gambar dokumen dikirim ke Anthropic Claude API untuk diekstrak.",
    "openai": "Teks dan gambar dokumen dikirim ke layanan AI OpenAI-compatible yang diatur admin (mis. Awan AI) untuk diekstrak.",
    "mock": "Mode uji: AI tiruan, tidak ada data yang dikirim keluar.",
}

# Di bawah ambang ini kategori soal hasil import masuk "Perlu diklasifikasikan" sampai user menyimpannya
CLASSIFY_CONFIDENCE = 0.75


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


# ------------------------------------------------------------------ config & upload

def config() -> ImportConfig:
    s = get_settings()
    prov = s.resolved_ai_provider
    model = None if prov == "none" else get_provider().model
    from app.services import local_ocr
    ocr = local_ocr.status() if not s.remote_worker_enabled else None
    return ImportConfig(
        upload_mode={"s3": "s3", "vercel_blob": "blob", "local": "direct"}.get(s.resolved_storage_backend, "unavailable"),
        max_upload_mb=s.max_upload_mb, max_pages=s.max_pages_per_document,
        accepted_extensions=list(ALLOWED_EXT), ai_provider=prov, ai_model=model,
        ai_configured=prov != "none", ai_data_notice=AI_NOTICE.get(prov),
        local_ocr_available=s.remote_worker_enabled or ocr.available,
        local_ocr_engine="ai-worker:tesseract" if s.remote_worker_enabled else ocr.engine,
        local_ocr_message=None if s.remote_worker_enabled else ocr.message,
    )


def _register(db: Session, user: User, filename: str, data: bytes, key: str | None, backend: str,
              folder_id: uuid.UUID | None = None) -> tuple[Document, bool]:
    s = get_settings()
    if folder_id is not None:
        from app.services.media_service import own_folder
        own_folder(db, user, folder_id)
    if len(data) == 0:
        raise _err(422, "empty_file", "File kosong")
    if len(data) > s.max_upload_mb * 1024 * 1024:
        raise _err(413, "file_too_large", f"Ukuran file maksimal {s.max_upload_mb} MB")
    if ext_of(filename) not in ALLOWED_EXT:
        raise _err(422, "unsupported_type", "Format tidak didukung. Gunakan PDF, DOCX, DOC, PPTX, XLSX, TXT, JPG, atau PNG.")
    try:
        mime = sniff_mime(data, filename)
    except DocumentReadError as e:
        raise _err(422, "unsupported_type", str(e)) from e
    digest = sha256(data)
    storage = get_storage(backend)
    existing = db.scalar(select(Document).where(Document.owner_id == user.id, Document.sha256 == digest))
    if existing is not None and existing.deleted_at is None:
        if key:  # file kembar yang baru diupload ke Blob tidak dipakai
            storage.delete(key)
        if folder_id is not None and existing.folder_id is None:
            existing.folder_id = folder_id
        from app.services.learning_material_service import register_document
        register_document(db, existing)  # retry/duplikat: tetap satu materi
        return existing, True
    if key is None:
        key = storage.put(user.id, filename, data)
    if existing is not None:  # pernah dihapus: hidupkan lagi baris lama (unik per owner+sha256)
        existing.deleted_at = None
        existing.storage_key, existing.storage_backend = key, backend
        existing.original_filename, existing.mime_type, existing.size_bytes = filename[:255], mime, len(data)
        existing.status = DocumentStatus.UPLOADED
        existing.folder_id = folder_id
        existing.created_at = datetime.now(UTC)
        doc = existing
    else:
        doc = Document(owner_id=user.id, original_filename=filename[:255], mime_type=mime, size_bytes=len(data),
                       sha256=digest, storage_key=key, storage_backend=backend, status=DocumentStatus.UPLOADED,
                       folder_id=folder_id)
        db.add(doc)
    db.flush()
    audit.record(db, "document.uploaded", user.id, "document", str(doc.id), meta={"size": len(data), "mime": mime})
    from app.services.learning_material_service import register_document
    register_document(db, doc)  # otomatis jadi Learning Material (idempotent)
    return doc, False


def upload_direct(db: Session, user: User, filename: str, data: bytes,
                  folder_id: uuid.UUID | None = None) -> tuple[Document, bool]:
    if get_settings().resolved_storage_backend == "unavailable":
        raise _err(503, "storage_not_configured", "Penyimpanan file belum terhubung ke server API")
    if get_settings().resolved_storage_backend != "local":
        raise _err(400, "use_blob_upload", "Server memakai object storage. Upload lewat jalur upload langsung.")
    return _register(db, user, filename, data, None, "local", folder_id)


def register_blob(db: Session, user: User, pathname: str, filename: str,
                  folder_id: uuid.UUID | None = None) -> tuple[Document, bool]:
    """Daftarkan file yang sudah diupload browser langsung ke object storage (s3) atau Vercel Blob."""
    backend = get_settings().resolved_storage_backend
    if backend not in ("s3", "vercel_blob"):
        raise _err(400, "blob_disabled", "Upload langsung ke object storage belum dikonfigurasi di server")
    # File hanya boleh berasal dari folder milik user ini (form/token upload dibuat dengan prefix tersebut)
    if not pathname.startswith(user_prefix(user.id)) or ".." in pathname:
        raise _err(403, "forbidden", "File bukan milik akun ini")
    storage = get_storage(backend)
    try:
        data = storage.get(pathname)
    except StorageError as e:
        raise _err(404, "blob_not_found", "File upload tidak ditemukan. Ulangi upload.") from e
    try:
        return _register(db, user, filename, data, pathname, backend, folder_id)
    except HTTPException:
        storage.delete(pathname)
        raise


def _load_bytes(doc: Document) -> bytes:
    cache = tmp_cache_path(doc.storage_key)
    if cache.exists():
        return cache.read_bytes()
    try:
        data = get_storage(doc.storage_backend).get(doc.storage_key)
    except StorageError as e:
        raise _err(410, "file_missing", "File dokumen tidak ditemukan di storage") from e
    try:
        cache.write_bytes(data)
    except OSError:
        pass
    return data


def own_document(db: Session, user: User, doc_id: uuid.UUID) -> Document:
    doc = db.get(Document, doc_id)
    if doc is None or doc.owner_id != user.id or doc.deleted_at is not None:
        raise _err(404, "not_found", "Dokumen tidak ditemukan")
    return doc


def readable_document(db: Session, user: User, doc_id: uuid.UUID) -> Document:
    """Pemilik, atau user lain bila dokumen ini bagian materi yang sudah diterbitkan (Content Studio)."""
    doc = db.get(Document, doc_id)
    if doc is None or doc.deleted_at is not None:
        raise _err(404, "not_found", "Dokumen tidak ditemukan")
    if doc.owner_id != user.id:
        from app.services.content_access import is_published
        if not is_published(db, document_id=doc.id):
            raise _err(404, "not_found", "Dokumen tidak ditemukan")
    return doc


def document_file(db: Session, user: User, doc_id: uuid.UUID) -> tuple[Document, bytes]:
    doc = readable_document(db, user, doc_id)
    return doc, _load_bytes(doc)


def delete_document(db: Session, user: User, doc_id: uuid.UUID) -> None:
    doc = own_document(db, user, doc_id)
    from app.services.content_access import guard_delete
    guard_delete(db, document_id=doc.id)
    for job in db.scalars(select(ExtractionJob).where(ExtractionJob.document_id == doc.id,
                                                      ExtractionJob.status.in_(ACTIVE | {JobStatus.ENRICHING}))):
        job.status = JobStatus.CANCELLED
    doc.deleted_at = datetime.now(UTC)
    try:
        get_storage(doc.storage_backend).delete(doc.storage_key)
    except StorageError:
        log.warning("gagal menghapus file dokumen %s dari storage, dibersihkan oleh rekonsiliasi", doc.id)
    audit.record(db, "document.deleted", user.id, "document", str(doc.id))


# ------------------------------------------------------------------ ringkasan

def _units(job: ExtractionJob) -> list[dict]:
    return list(job.pages or [])


def _counts(db: Session, job_ids: list[uuid.UUID]) -> dict[uuid.UUID, dict[str, int]]:
    out: dict[uuid.UUID, dict[str, int]] = {}
    if not job_ids:
        return out
    for jid, st, n in db.execute(select(ExtractedQuestion.job_id, ExtractedQuestion.review_status, func.count())
                                 .where(ExtractedQuestion.job_id.in_(job_ids))
                                 .group_by(ExtractedQuestion.job_id, ExtractedQuestion.review_status)):
        out.setdefault(jid, {})[st.value] = n
    return out


def job_brief(job: ExtractionJob, counts: dict[str, int]) -> JobBrief:
    units = _units(job)
    return JobBrief(
        id=job.id, status=job.status, progress_pct=job.progress_pct, engine=job.engine, total_units=len(units),
        done_units=sum(1 for u in units if u["status"] in ("done", "failed", "skipped")),
        candidates=sum(counts.values()), approved=counts.get("approved", 0), rejected=counts.get("rejected", 0),
        pending=counts.get("pending", 0), error_message=job.error_message, created_at=job.created_at,
        finished_at=job.finished_at,
    )


def list_documents(db: Session, user: User, folder_id: uuid.UUID | None = None) -> list[DocumentOut]:
    stmt = select(Document).where(Document.owner_id == user.id, Document.deleted_at.is_(None))
    if folder_id is not None:
        stmt = stmt.where(Document.folder_id == folder_id)
    docs = list(db.scalars(stmt.order_by(Document.created_at.desc()).limit(200)))
    if not docs:
        return []
    jobs = list(db.scalars(select(ExtractionJob).where(ExtractionJob.document_id.in_([d.id for d in docs]),
                                                       ExtractionJob.target == ImportTarget.QUESTIONS)
                           .order_by(ExtractionJob.created_at.desc())))
    latest: dict[uuid.UUID, ExtractionJob] = {}
    for j in jobs:
        latest.setdefault(j.document_id, j)
    counts = _counts(db, [j.id for j in latest.values()])
    saved = dict(db.execute(select(Question.source_document_id, func.count()).where(
        Question.source_document_id.in_([d.id for d in docs]), Question.deleted_at.is_(None),
        Question.owner_id == user.id).group_by(Question.source_document_id)).all())
    fids = {d.folder_id for d in docs if d.folder_id}
    folders = dict(db.execute(select(MediaFolder.id, MediaFolder.name).where(MediaFolder.id.in_(fids))).all()) if fids else {}
    cards = _cards_by_document(db, user, [d.id for d in docs])
    per_doc: dict[uuid.UUID, dict[str, int]] = {}
    for (doc_id, _cid), (kind, _at) in cards.items():
        per_doc.setdefault(doc_id, {}).setdefault(kind, 0)
        per_doc[doc_id][kind] += 1
    return [DocumentOut(id=d.id, original_filename=d.original_filename, mime_type=d.mime_type, size_bytes=d.size_bytes,
                        page_count=d.page_count, status=d.status, created_at=d.created_at, folder_id=d.folder_id,
                        folder_name=folders.get(d.folder_id) if d.folder_id else None,
                        latest_job=job_brief(latest[d.id], counts.get(latest[d.id].id, {})) if d.id in latest else None,
                        questions_saved=saved.get(d.id, 0),
                        vocabulary_added=per_doc.get(d.id, {}).get(StudyCardKind.VOCABULARY, 0),
                        kanji_added=per_doc.get(d.id, {}).get(StudyCardKind.KANJI, 0))
            for d in docs]


def _cards_by_document(db: Session, user: User, doc_ids: list[uuid.UUID]) -> dict[tuple, tuple]:
    """Kartu kosakata/kanji yang berasal dari dokumen: lewat soal hasil import (source_question_id atau konteks koleksi)
    atau konteks yang langsung menunjuk dokumen. Return {(doc_id, card_id): (kind, created_at)} tanpa duplikat."""
    if not doc_ids:
        return {}
    out: dict[tuple, tuple] = {}
    base = select(StudyCard.kind, StudyCard.created_at, StudyCard.id).where(StudyCard.user_id == user.id)
    q1 = base.add_columns(Question.source_document_id).join(Question, Question.id == StudyCard.source_question_id).where(
        Question.source_document_id.in_(doc_ids))
    q2 = base.add_columns(CollectionContext.document_id).join(CollectionContext, CollectionContext.card_id == StudyCard.id).where(
        CollectionContext.document_id.in_(doc_ids))
    q3 = (base.add_columns(Question.source_document_id).join(CollectionContext, CollectionContext.card_id == StudyCard.id)
          .join(Question, Question.id == CollectionContext.question_id).where(Question.source_document_id.in_(doc_ids)))
    for q in (q1, q2, q3):
        for kind, at, cid, doc_id in db.execute(q):
            out[(doc_id, cid)] = (kind, at)
    return out


def summary(db: Session, user: User, now: datetime | None = None) -> ImportSummary:
    now = now or datetime.now(UTC)
    week = now - timedelta(days=7)
    docs = list(db.scalars(select(Document).where(Document.owner_id == user.id, Document.deleted_at.is_(None))))
    ids = [d.id for d in docs]
    latest: dict[uuid.UUID, ExtractionJob] = {}
    if ids:
        for j in db.scalars(select(ExtractionJob).where(ExtractionJob.document_id.in_(ids),
                                                        ExtractionJob.target == ImportTarget.QUESTIONS)
                            .order_by(ExtractionJob.created_at.desc())):
            latest.setdefault(j.document_id, j)
    counts = _counts(db, [j.id for j in latest.values()])
    extracted = {j.id: sum(counts.get(j.id, {}).values()) for j in latest.values()}
    unique_cards: dict[uuid.UUID, tuple] = {}
    for (_doc, cid), val in _cards_by_document(db, user, ids).items():
        unique_cards[cid] = val
    def n(kind, since=None):
        return sum(1 for k, at in unique_cards.values() if k == kind and (since is None or at >= since))
    return ImportSummary(
        total_documents=len(docs), documents_week=sum(1 for d in docs if d.created_at >= week),
        questions_extracted=sum(extracted.values()),
        questions_week=sum(extracted[j.id] for j in latest.values() if j.created_at >= week),
        vocabulary_added=n(StudyCardKind.VOCABULARY), vocabulary_week=n(StudyCardKind.VOCABULARY, week),
        kanji_added=n(StudyCardKind.KANJI), kanji_week=n(StudyCardKind.KANJI, week),
    )


def move_document(db: Session, user: User, doc_id: uuid.UUID, folder_id: uuid.UUID | None, move_questions: bool) -> Document:
    """Pindahkan dokumen ke folder. Bila move_questions, soal yang sudah disimpan dari dokumen ini ikut pindah."""
    doc = own_document(db, user, doc_id)
    if folder_id is not None:
        from app.services.media_service import own_folder
        own_folder(db, user, folder_id)
    doc.folder_id = folder_id
    if move_questions:
        db.execute(update(Question).where(Question.source_document_id == doc.id, Question.owner_id == user.id)
                   .values(folder_id=folder_id))
    db.flush()
    return doc


def document_out(db: Session, user: User, doc: Document, duplicate: bool = False) -> DocumentOut:
    for d in list_documents(db, user):
        if d.id == doc.id:
            d.duplicate = duplicate
            return d
    raise _err(404, "not_found", "Dokumen tidak ditemukan")


def own_job(db: Session, user: User, job_id: uuid.UUID,
            target: ImportTarget = ImportTarget.QUESTIONS) -> tuple[ExtractionJob, Document]:
    row = db.execute(select(ExtractionJob, Document).join(Document, Document.id == ExtractionJob.document_id)
                     .where(ExtractionJob.id == job_id, Document.owner_id == user.id,
                            ExtractionJob.target == target)).first()
    if row is None:
        raise _err(404, "not_found", "Proses import tidak ditemukan")
    return row[0], row[1]


def job_out(db: Session, job: ExtractionJob, doc: Document) -> JobOut:
    b = job_brief(job, _counts(db, [job.id]).get(job.id, {}))
    meta = job.meta or {}
    return JobOut(**b.model_dump(), document_id=doc.id, document_filename=doc.original_filename,
                  units=[UnitOut(**{k: u.get(k) for k in UnitOut.model_fields}) for u in _units(job)],
                  warnings=meta.get("warnings", []), answer_key_found=len(meta.get("answer_key", [])),
                  llm_provider=job.llm_provider, llm_model=job.llm_model,
                  retry_after_seconds=meta.get("retry_after_seconds"), last_error_code=meta.get("last_error_code"),
                  page_manifest=_manifest(job, doc), screening=_screening_brief(meta.get("screening")))


def _manifest(job: ExtractionJob, doc: Document) -> dict | None:
    from app.services import import_screening
    return import_screening.manifest(job, doc) if job.pages else None


def _screening_brief(sc: dict | None) -> dict | None:
    """Ringkasan screening tanpa teks bacaan penuh (teks bacaan dikirim lewat kandidat yang merujuknya)."""
    if not sc:
        return None
    out = {k: v for k, v in sc.items() if k != "passages"}
    out["passages"] = [{k: v for k, v in p.items() if k != "text"} | {"chars": (p.get("features") or {}).get("chars")}
                       for p in sc.get("passages", [])]
    return out


# ------------------------------------------------------------------ job

def prepare_local_ocr(units: list[Unit], warnings: list[str]) -> str | None:
    """Mode tanpa AI: halaman scan/gambar dibaca OCR lokal (Tesseract, tanpa API eksternal).
    - Produksi (AI_WORKER_URL terisi): OCR dikerjakan AI Worker VPS lewat antrean Redis/Celery (ocr_dispatch).
    - Tanpa worker (development/test): OCR dijalankan backend sendiri di latar belakang.
    Bila engine OCR tidak terpasang, pesan instalasi yang jelas ditampilkan (bukan "aktifkan AI")."""
    from app.services import local_ocr
    scans = [u for u in units if u.kind == "scan"]
    if not scans:
        return None
    if get_settings().remote_worker_enabled:
        for u in scans:
            u.method = "local_ocr"
        warnings.append(f"{len(scans)} halaman berupa gambar/scan dibaca OCR lokal di AI Worker VPS MANABI "
                        "(Tesseract, tanpa API eksternal). Periksa teks dan soal hasil OCR.")
        return "ai-worker:tesseract"  # diganti versi engine nyata saat worker melapor
    st = local_ocr.status()
    if not st.available:
        for u in scans:
            u.status, u.error = "skipped", st.message
        if all(u.status == "skipped" for u in units):
            raise _err(422, "ocr_unavailable", st.message or "OCR lokal tidak tersedia di server")
        warnings.append(f"{len(scans)} halaman scan dilewati: {st.message}")
        return None
    for u in scans:
        u.method = "local_ocr"
    warnings.append(f"{len(scans)} halaman berupa gambar/scan dibaca dengan OCR lokal ({st.engine}) di server MANABI, "
                    "tanpa API eksternal. Periksa teks dan soal hasil OCR.")
    return st.engine


def waiting_for_worker(job: ExtractionJob, u: dict) -> bool:
    """Unit scan yang OCR-nya dikerjakan AI Worker VPS dan hasilnya belum masuk: dilewati oleh step()."""
    return (job.engine == "rule" and u.get("kind") == "scan" and u.get("method") == "local_ocr"
            and u.get("status") == "pending" and not u.get("ocr_done") and get_settings().remote_worker_enabled)


def has_runnable(job: ExtractionJob) -> bool:
    """Ada unit yang bisa diproses sekarang: unit pending pertama (berurutan) tidak sedang menunggu AI Worker."""
    first = next((u for u in job.pages or [] if u.get("status") == "pending"), None)
    return first is not None and not waiting_for_worker(job, first)


AI_NOT_CONFIGURED_MSG = ("Mode AI belum bisa dipakai: API key AI belum diisi. Admin bisa mengisinya di Setting > "
                         "Pengaturan AI (Gemini, Anthropic, atau Awan AI). Pilih mode tanpa AI, atau isi API key dulu.")


def resolve_mode(extraction_mode: str | None, use_ai: bool, vision: bool) -> tuple[bool, bool]:
    """Terjemahkan menu ekstraksi admin ke (use_ai, vision). Mode "ai" wajib punya provider: tidak diam-diam turun ke
    mode lokal. Mode AI membaca halaman sebagai gambar (vision), paling akurat untuk 読解 dan teks tegak."""
    if extraction_mode == "local":
        return False, False
    if extraction_mode == "ai":
        if get_settings().resolved_ai_provider == "none":
            raise _err(422, "ai_not_configured", AI_NOT_CONFIGURED_MSG)
        return True, True
    return use_ai, vision


def start_job(db: Session, user: User, doc_id: uuid.UUID, *, use_ai: bool, ai_consent: bool,
              vision: bool = False, extraction_mode: str | None = None) -> ExtractionJob:
    doc = own_document(db, user, doc_id)
    active = db.scalar(select(ExtractionJob).where(ExtractionJob.document_id == doc.id, ExtractionJob.status.in_(ACTIVE),
                                                   ExtractionJob.target == ImportTarget.QUESTIONS))
    if active is not None:
        return active
    use_ai, vision = resolve_mode(extraction_mode, use_ai, vision)
    s = get_settings()
    engine = "ai" if use_ai and s.resolved_ai_provider != "none" else "rule"
    if engine == "ai" and not ai_consent:
        raise _err(422, "ai_consent_required", "Setujui pengiriman isi dokumen ke layanan AI, atau pilih mode tanpa AI")
    data = _load_bytes(doc)
    try:
        units, page_count, warnings = read_units(data, doc.mime_type, s.max_pages_per_document,
                                                 force_scan=vision and engine == "ai")
    except DocumentReadError as e:
        doc.status = DocumentStatus.FAILED
        raise _err(422, "unreadable", str(e)) from e
    if not units:
        raise _err(422, "empty_document", "Tidak ada teks yang bisa dibaca dari dokumen ini")
    ocr_engine = None
    if engine == "rule":
        ocr_engine = prepare_local_ocr(units, warnings)
        warnings.append("Mode tanpa AI: soal dideteksi dari pola teks. Hasil wajib diperiksa.")
    doc.page_count = page_count
    doc.rights_confirmed = True
    doc.status = DocumentStatus.PROCESSING
    prov = get_provider() if engine == "ai" else None
    job = ExtractionJob(
        document_id=doc.id, status=JobStatus.EXTRACTING, engine=engine, cursor=0,
        pages=[u.to_dict() for u in units], meta={"warnings": warnings, "answer_key": []},
        raw_text="\n\n".join(u.text for u in units if u.kind == "text")[:500_000],
        ocr_engine=("llm_vision" if prov else ocr_engine), llm_provider=prov.name if prov else None,
        llm_model=prov.model if prov else None, prompt_version=PROMPT_VERSION if prov else "rule-v1",
        started_at=datetime.now(UTC),
    )
    db.add(job)
    db.flush()
    audit.record(db, "import.started", user.id, "extraction_job", str(job.id), meta={"engine": engine, "units": len(units)})
    return job


def run_in_background(job_id: uuid.UUID, owner_id: uuid.UUID, max_seconds: int = 3600) -> None:
    """Jalankan job ekstraksi sampai selesai di luar request HTTP (BackgroundTasks, sesi DB sendiri).
    Dipakai Content Studio: admin cukup menekan Start processing, tidak perlu membuka halaman Document Import.
    Aman dijalankan bersamaan dengan polling /step dari browser karena setiap langkah memakai lease."""
    from app.db.session import SessionLocal
    deadline = time.monotonic() + max_seconds
    try:
        with SessionLocal() as db:
            user = db.get(User, owner_id)
            if user is None:
                return
            while time.monotonic() < deadline:
                before = db.get(ExtractionJob, job_id)
                if before is None or before.status not in ACTIVE:
                    return
                if not has_runnable(before):
                    return  # sisa unit menunggu AI Worker; callback worker yang melanjutkan job
                progress_before = before.progress_pct
                job = step(db, user, job_id)
                db.refresh(job)
                if job.status not in ACTIVE:
                    return
                wait = (job.meta or {}).get("retry_after_seconds")
                if wait:
                    time.sleep(min(int(wait), 60))
                elif job.progress_pct == progress_before:
                    time.sleep(3)  # proses lain memegang lease, atau unit besar masih berjalan
    except Exception:  # noqa: BLE001 - tugas latar tidak boleh menjatuhkan proses server
        log.exception("Job ekstraksi %s gagal dijalankan di latar belakang", job_id)


def cancel_job(db: Session, user: User, job_id: uuid.UUID) -> ExtractionJob:
    job, doc = own_job(db, user, job_id)
    if job.status in ACTIVE:
        job.status = JobStatus.CANCELLED
        job.finished_at = datetime.now(UTC)
        doc.status = DocumentStatus.UPLOADED
    return job


def _acquire_lease(db: Session, job: ExtractionJob) -> bool:
    now = datetime.now(UTC)
    token = uuid.uuid4().hex
    meta = dict(job.meta or {})
    lease = meta.get("lease_until")
    if lease and datetime.fromisoformat(lease) > now:
        return False
    meta["lease_until"] = (now + timedelta(seconds=LEASE_S)).isoformat()
    meta["lease_token"] = token
    # Update bersyarat: hanya berhasil bila lease belum diambil proses lain sejak dibaca
    res = db.execute(update(ExtractionJob).where(ExtractionJob.id == job.id, ExtractionJob.updated_at == job.updated_at)
                     .values(meta=meta, updated_at=func.now()))
    db.commit()
    if res.rowcount != 1:
        return False
    db.refresh(job)
    return job.meta.get("lease_token") == token


def _release(job: ExtractionJob) -> None:
    meta = dict(job.meta or {})
    meta.pop("lease_until", None)
    meta.pop("lease_token", None)
    job.meta = meta


def step(db: Session, user: User, job_id: uuid.UUID) -> ExtractionJob:
    job, doc = own_job(db, user, job_id)
    if job.status not in ACTIVE:
        return job
    if not _acquire_lease(db, job):
        return job  # proses lain sedang berjalan, klien cukup polling
    started = time.monotonic()
    units = _units(job)
    data: bytes | None = None
    meta = dict(job.meta or {})
    meta.pop("retry_after_seconds", None)
    meta.pop("last_error_code", None)
    seq = (db.scalar(select(func.max(ExtractedQuestion.sequence_no)).where(ExtractedQuestion.job_id == job.id)) or 0)
    try:
        for u in units:
            if u["status"] != "pending":
                continue
            if waiting_for_worker(job, u):
                # hasil OCR dari AI Worker belum masuk (callback /internal/documents). Detektor pola membawa konteks
                # antarhalaman (soal lintas halaman, nomor terakhir), jadi unit berikutnya menunggu urutannya.
                break
            if time.monotonic() - started > STEP_TIME_BUDGET_S:
                break
            job.status = JobStatus.STRUCTURING if u["kind"] == "text" else JobStatus.EXTRACTING
            try:
                if data is None and ((u["kind"] == "scan" and not u.get("ocr_done")) or _wants_pdf_underline(job, doc, u)):
                    data = _load_bytes(doc)
                with ai_context(user_id=user.id, purpose="content_studio_extract"):
                    result = _process_unit(job, doc, u, data)
            except LLMProviderError as e:
                if e.retryable:
                    meta["retry_after_seconds"] = 30 if e.code == "ai_rate_limited" else 10
                    meta["last_error_code"] = e.code
                    job.error_message = e.message
                    break
                u["status"], u["error"] = "failed", e.message
                meta["last_error_code"] = e.code
                if e.code in ("ai_auth", "ai_model", "ai_not_configured"):
                    # Kesalahan konfigurasi: hentikan job agar tidak menghabiskan semua unit dengan error yang sama
                    job.status = JobStatus.FAILED
                    job.error_message = e.message
                    break
                continue
            except LocalOcrError as e:
                u["status"], u["error"] = "failed", str(e)
                meta["last_error_code"] = "ocr_unavailable" if e.fatal else "ocr_failed"
                if e.fatal:
                    # Engine OCR tidak terpasang: semua halaman scan pasti gagal, hentikan dengan pesan instalasi
                    job.status = JobStatus.FAILED
                    job.error_message = str(e)
                    break
                continue
            except Exception as e:  # noqa: BLE001 - satu unit rusak tidak boleh menggagalkan semua
                log.exception("unit %s gagal: %s", u["index"], e)
                u["status"], u["error"] = "failed", "Bagian ini gagal diproses"
                continue
            if u["kind"] == "scan" and result.transcribed_text:
                u["text"] = result.transcribed_text[:20000]
            if u["kind"] == "scan" and job.engine == "rule" and "underline" not in u:
                u["underline"] = {"method": "scan_line_geometry", "count": (u.get("text") or "").count("<u>")}
            conf = u.get("ocr_confidence")
            if u.get("method") == "local_ocr":
                if not u.get("text"):
                    meta["warnings"] = meta.get("warnings", []) + [
                        f"Halaman {u['pages'][0]}: OCR lokal tidak menemukan teks (halaman kosong atau gambar saja)."]
                elif conf is not None and conf < LOW_OCR_CONFIDENCE:
                    meta["warnings"] = meta.get("warnings", []) + [
                        f"Halaman {u['pages'][0]}: keyakinan OCR lokal rendah ({round(conf * 100)}%). Cek teks dan soalnya."]
            meta["answer_key"] = meta.get("answer_key", []) + [k.model_dump() for k in result.answer_key]
            for q in result.questions:
                if len(q.options) < 2 or not q.stem_ja.strip():
                    continue
                seq += 1
                if q.page is None and len(u["pages"]) == 1:
                    q.page = u["pages"][0]
                detected = q.model_dump(mode="json")
                detected["unit_index"] = u["index"]  # posisi di dokumen untuk timeline section (pass 2)
                db.add(ExtractedQuestion(
                    job_id=job.id, sequence_no=seq, page_number=q.page, source_excerpt=_excerpt(u.get("text", ""), q),
                    detected=detected, answer_origin=_origin(q.answer.source),
                    confidence=q.confidence, uncertain_spans=q.uncertain_spans or None,
                ))
            u["status"], u["questions"], u["error"] = "done", len(result.questions), None
            job.error_message = None
            # Simpan kemajuan setiap unit, supaya timeout tidak menghapus hasil unit sebelumnya
            job.pages = units
            flag_modified(job, "pages")
            done = sum(1 for x in units if x["status"] != "pending")
            job.progress_pct = min(99, int(done * 100 / len(units)))
            job.meta = {**meta, "lease_until": job.meta.get("lease_until"), "lease_token": job.meta.get("lease_token")}
            db.commit()
        job.pages = units
        flag_modified(job, "pages")
        job.meta = meta
        if job.status != JobStatus.FAILED and all(x["status"] != "pending" for x in units):
            _finalize(db, job, doc)
        elif job.status == JobStatus.FAILED:
            job.finished_at = datetime.now(UTC)
            doc.status = DocumentStatus.FAILED
    finally:
        _release(job)
        flag_modified(job, "meta")
        db.commit()
    return job


def ocr_unit(doc: Document, u: dict, data: bytes | None) -> None:
    """OCR lokal satu unit scan (satu halaman PDF atau satu gambar). Teks, confidence dan engine disimpan di unit
    (provenance per halaman). Melempar LocalOcrError bila gagal."""
    from app.services import local_ocr
    if u.get("ocr_done"):
        return  # teks sudah diisi hasil OCR AI Worker
    page = u["pages"][0] if u["pages"] else 1
    res = local_ocr.ocr_page(data or b"", doc.mime_type, page)
    text = local_ocr.normalize_ocr_text(res.text)
    u["text"] = f"[[HALAMAN {page}]]\n{text}"[:20000] if text.strip() else ""
    u["method"] = "local_ocr"
    u["ocr_confidence"] = round(res.confidence, 3) if res.confidence is not None else None
    u["ocr_engine"] = local_ocr.status().engine
    u["ocr_done"] = True


def _wants_pdf_underline(job: ExtractionJob, doc: Document, u: dict) -> bool:
    return (job.engine == "rule" and u.get("kind") == "text" and doc.mime_type == MIME_BY_EXT["pdf"]
            and "underline" not in u)


def mark_pdf_underlines(u: dict, data: bytes | None) -> None:
    """PDF digital: bungkus kata bergaris bawah di teks unit dengan <u>…</u> (posisi huruf text layer + garis pada
    render halaman). Kemunculan ganda tidak ditebak, dicatat sebagai ambigu. Kegagalan tidak menggagalkan unit."""
    from app.services import underline as ul
    info = {"method": ul.METHOD_PDF, "count": 0, "ambiguous": []}
    if not data:
        u["underline"] = info
        return
    parts = re.split(r"(\[\[HALAMAN \d+\]\])", u.get("text") or "")
    page = u["pages"][0] if u.get("pages") else None
    out = []
    try:
        for part in parts:
            m = re.match(r"\[\[HALAMAN (\d+)\]\]", part)
            if m:
                page = int(m.group(1))
                out.append(part)
                continue
            if page and part.strip():
                found, amb = ul.pdf_underlined_strings(data, page)
                part, dup = ul.mark_text(part, found)
                info["count"] += len(found) - len(dup)
                info["ambiguous"] += dup + (["garis tidak pasti"] if amb else [])
            out.append(part)
        u["text"] = "".join(out)[:20000]
    except Exception as e:  # noqa: BLE001
        log.warning("deteksi garis bawah PDF gagal untuk unit %s: %s", u.get("index"), type(e).__name__)
        info["error"] = "deteksi garis bawah gagal"
    u["underline"] = info


def _process_unit(job: ExtractionJob, doc: Document, u: dict, data: bytes | None) -> ExtractionResult:
    hint = f"halaman {', '.join(map(str, u['pages']))}" if u["pages"] else "dokumen"
    if job.engine == "rule":
        if _wants_pdf_underline(job, doc, u):
            mark_pdf_underlines(u, data)
        if u["kind"] == "scan":
            ocr_unit(doc, u, data)
        # konteks dari unit sebelumnya (section aktif, nomor terakhir, soal lintas halaman); disimpan di unit supaya
        # proses ulang satu unit memakai konteks yang sama
        state_in = u.get("rule_state_in")
        if state_in is None:
            prev = next((x for x in _units(job) if x.get("index") == u.get("index", 0) - 1), None)
            state_in = (prev or {}).get("rule_state_out") or {}
        res, state_out = rule_extract_state(u["text"], page=u["pages"][0] if len(u["pages"]) == 1 else None,
                                            state=state_in)
        u["rule_state_in"], u["rule_state_out"] = state_in, state_out
        if u["kind"] == "scan":
            res.transcribed_text = u["text"]
        return res
    prov = get_provider()
    if u["kind"] == "text":
        res, _ = prov.generate_structured(system=SYSTEM_PROMPT, user_content=user_prompt_for_text(u["text"], hint),
                                          schema=ExtractionResult, prompt_version=PROMPT_VERSION)
        return res
    if doc.mime_type == MIME_BY_EXT["pdf"]:
        att = Attachment("application/pdf", page_pdf_bytes(data, u["pages"][0]))
    else:
        att = Attachment(doc.mime_type, data)
    res, _ = prov.generate_structured(system=SYSTEM_PROMPT, user_content=user_prompt_for_scan(hint),
                                      schema=ExtractionResult, prompt_version=PROMPT_VERSION, attachments=[att])
    return res


def _origin(source: str) -> AnswerOrigin:
    return {"document": AnswerOrigin.SOURCE_DOCUMENT, "ai_suggested": AnswerOrigin.AI_SUGGESTED}.get(source, AnswerOrigin.UNKNOWN)


def _excerpt(text: str, q: DetectedQuestion) -> str:
    if text:
        from app.services import underline as ul
        probe = q.stem_ja[:12]
        i = ul.plain(text).find(probe) if probe else -1
        if i >= 0:
            a, b = ul.tagged_index(text, max(0, i - 150)), ul.tagged_index(text, i + len(q.stem_ja) + 250)
            return text[a:b].strip()
    return (q.stem_ja + "\n" + "\n".join(f"{i + 1}. {o}" for i, o in enumerate(q.options)))[:1000]


def _norm_num(s: str | None) -> str:
    import unicodedata
    return "".join(ch for ch in unicodedata.normalize("NFKC", s or "") if ch.isdigit())


def _finalize(db: Session, job: ExtractionJob, doc: Document) -> None:
    """Cocokkan daftar kunci jawaban terpisah (mis. di halaman akhir) dengan soal yang belum punya kunci sumber."""
    key = (job.meta or {}).get("answer_key", [])
    if key:
        cands = list(db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.job_id == job.id)))
        by_num: dict[str, list[ExtractedQuestion]] = {}
        for c in cands:
            by_num.setdefault(_norm_num(c.detected.get("number")), []).append(c)
        for entry in key:
            num = _norm_num(entry.get("number"))
            matches = by_num.get(num, [])
            if entry.get("section"):
                sec = [c for c in matches if (c.detected.get("section") or "").replace(" ", "") == entry["section"].replace(" ", "")]
                matches = sec or matches
            if len(matches) != 1:
                continue  # ambigu (nomor sama di beberapa bagian tanpa label): biarkan user memutuskan
            c = matches[0]
            if c.detected.get("answer", {}).get("source") == "document":
                continue
            pos = entry.get("position")
            if pos and pos <= len(c.detected.get("options", [])):
                d = dict(c.detected)
                d["answer"] = {"position": pos, "source": "document",
                               "evidence": f"Daftar kunci jawaban: {entry.get('section') or ''} {entry.get('number')}-{pos}".strip()}
                c.detected = d
                c.answer_origin = AnswerOrigin.SOURCE_DOCUMENT
    ocr_text = [u.get("text", "") for u in (job.pages or []) if u.get("method") == "local_ocr" and u.get("text")]
    if ocr_text:
        # Teks hasil OCR lokal ikut disimpan apa adanya (raw_text) agar bisa diaudit dan dibaca sebagai teks halaman
        job.raw_text = "\n\n".join(u.get("text", "") for u in job.pages if u.get("text"))[:500_000]
    db.flush()
    try:
        # Pass 2: peta section seluruh dokumen, bacaan N1 tanpa heading, 聴解, garis bawah, confidence dari bukti
        from app.services import import_screening
        import_screening.run(db, job, doc)
    except Exception:  # noqa: BLE001 - screening gagal tidak boleh menghilangkan hasil ekstraksi
        log.exception("screening job %s gagal", job.id)
        meta = dict(job.meta or {})
        meta["warnings"] = meta.get("warnings", []) + ["Screening section otomatis gagal. Kandidat tetap bisa direview."]
        job.meta = meta
    job.status = JobStatus.AWAITING_REVIEW
    job.progress_pct = 100
    job.finished_at = datetime.now(UTC)
    doc.status = DocumentStatus.PROCESSED


# ------------------------------------------------------------------ review

def _candidate_data(c: ExtractedQuestion) -> tuple[CandidateData | None, str | None]:
    if c.edited:
        try:
            return CandidateData.model_validate(c.edited), None
        except ValueError as e:
            return None, str(e)[:300]
    d = c.detected
    ans = d.get("answer") or {}
    try:
        return CandidateData(
            category=d["category"], question_type=d.get("question_type"), prompt_ja=d.get("prompt_ja"),
            passage_ja=d.get("passage_ja"), stem_ja=d["stem_ja"], target_text=(d.get("target_text") or None) and d["target_text"][:64],
            options=d.get("options", []), correct_position=ans.get("position") if ans.get("source") != "none" else None,
            answer_confirmed=False, explanation=d.get("explanation_from_source"),
            figure_description=d.get("figure_description_id"), include_figure=bool(d.get("figure_box")),
        ), None
    except (ValueError, KeyError) as e:
        return None, f"Struktur hasil deteksi tidak lengkap: {str(e)[:200]}"


def _duplicate_of(db: Session, user: User, data: CandidateData | None) -> uuid.UUID | None:
    if data is None:
        return None
    rows = db.execute(select(Question.id, QuestionOption.text_ja).join(QuestionOption, QuestionOption.question_id == Question.id)
                      .where(Question.owner_id == user.id, Question.deleted_at.is_(None), Question.stem_ja == data.stem_ja)
                      .order_by(Question.id, QuestionOption.position)).all()
    by_q: dict[uuid.UUID, list[str]] = {}
    for qid, t in rows:
        by_q.setdefault(qid, []).append(t)
    for qid, opts in by_q.items():
        if opts == data.options:
            return qid
    return None


def candidate_out(db: Session, user: User, c: ExtractedQuestion, job: ExtractionJob | None = None,
                  passages: dict | None = None) -> CandidateOut:
    """passages: {passage_id: (record, kandidat tertaut berurutan)} dari reading_passages.job_passages (tanpa N+1)."""
    from app.services import import_screening, reading_passages
    data, invalid = _candidate_data(c)
    ans = c.detected.get("answer") or {}
    sc = c.detected.get("screening")
    passage = None
    if c.passage_id is not None:
        if passages is None or c.passage_id not in passages:
            from app.models import ReadingPassage
            rec = db.get(ReadingPassage, c.passage_id)
            linked = list(db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.passage_id == c.passage_id)
                                     .order_by(ExtractedQuestion.question_order, ExtractedQuestion.sequence_no)))
        else:
            rec, linked = passages[c.passage_id]
        if rec is not None and rec.deleted_at is None:
            passage = reading_passages.passage_dict(rec, linked)
            passage["question_order"] = c.question_order
    elif sc and sc.get("passage_id"):
        if job is None:
            job = db.get(ExtractionJob, c.job_id)
        legacy = import_screening.passage_text(job, sc.get("passage_id"))
        if legacy and legacy.get("text"):
            passage = {k: legacy.get(k) for k in ("id", "page", "text", "role", "features", "question_ids")}
    return CandidateOut(
        id=c.id, sequence_no=c.sequence_no, number=c.detected.get("number"), section=c.detected.get("section"),
        page=c.page_number, source_excerpt=c.source_excerpt, data=data, raw=c.detected, invalid_reason=invalid,
        answer_source=ans.get("source", "none"), answer_origin=c.answer_origin, answer_evidence=ans.get("evidence"),
        confidence=c.confidence, uncertain_spans=c.uncertain_spans or [], review_status=c.review_status,
        question_id=c.question_id, edited=c.edited is not None,
        duplicate_question_id=_duplicate_of(db, user, data) if c.review_status == ReviewStatus.PENDING else None,
        screening=sc, passage=passage, passage_record_id=c.passage_id, question_order=c.question_order,
    )


def list_candidates(db: Session, user: User, job_id: uuid.UUID) -> list[CandidateOut]:
    from app.services import reading_passages
    job, _ = own_job(db, user, job_id)
    recs, linked = reading_passages.job_passages(db, job.id)
    ctx = {pid: (recs[pid], linked.get(pid, [])) for pid in recs}
    cands = db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.job_id == job.id).order_by(ExtractedQuestion.sequence_no))
    return [candidate_out(db, user, c, job, passages=ctx) for c in cands]


def _own_candidate(db: Session, user: User, cid: uuid.UUID) -> tuple[ExtractedQuestion, ExtractionJob, Document]:
    row = db.execute(select(ExtractedQuestion, ExtractionJob, Document)
                     .join(ExtractionJob, ExtractionJob.id == ExtractedQuestion.job_id)
                     .join(Document, Document.id == ExtractionJob.document_id)
                     .where(ExtractedQuestion.id == cid, Document.owner_id == user.id)).first()
    if row is None:
        raise _err(404, "not_found", "Kandidat soal tidak ditemukan")
    return row[0], row[1], row[2]


def edit_candidate(db: Session, user: User, cid: uuid.UUID, data: CandidateData) -> ExtractedQuestion:
    c, _, _ = _own_candidate(db, user, cid)
    if c.review_status == ReviewStatus.APPROVED:
        raise _err(409, "already_approved", "Soal sudah disimpan ke bank soal. Edit dari Question Bank.")
    from app.services import import_screening
    import_screening.validate_audio_link(db, user, data.audio_asset_id, data.audio_start_ms, data.audio_end_ms)
    c.edited = data.model_dump(mode="json")
    import_screening.after_edit(c, data)
    return c


def approve(db: Session, user: User, ids: list[uuid.UUID], tags: list[str]) -> ApproveOut:
    created: list[uuid.UUID] = []
    skipped: list[dict] = []
    for cid in ids:
        c, job, doc = _own_candidate(db, user, cid)
        if c.review_status == ReviewStatus.APPROVED:
            skipped.append({"id": str(cid), "reason": "Sudah disimpan"})
            continue
        data, invalid = _candidate_data(c)
        if data is None:
            skipped.append({"id": str(cid), "reason": invalid or "Data tidak valid"})
            continue
        detected_src = (c.detected.get("answer") or {}).get("source", "none")
        detected_pos = (c.detected.get("answer") or {}).get("position")
        if data.correct_position is None:
            origin = AnswerOrigin.UNKNOWN
        elif data.answer_confirmed or (c.edited is not None and data.correct_position != detected_pos):
            origin = AnswerOrigin.USER_VERIFIED  # user memilih/menegaskan jawaban sendiri
        elif detected_src == "document":
            origin = AnswerOrigin.SOURCE_DOCUMENT
        else:
            origin = AnswerOrigin.AI_SUGGESTED
        verification = (VerificationStatus.VERIFIED if origin in (AnswerOrigin.USER_VERIFIED, AnswerOrigin.SOURCE_DOCUMENT)
                        else VerificationStatus.NEEDS_REVIEW)
        from app.services import import_screening
        try:
            audio = import_screening.validate_audio_link(db, user, data.audio_asset_id, data.audio_start_ms,
                                                         data.audio_end_ms)
        except HTTPException as e:
            skipped.append({"id": str(cid), "reason": e.detail.get("message") if isinstance(e.detail, dict) else str(e.detail)})
            continue
        from app.services import reading_passages
        shared, problem = reading_passages.approve_problem(db, c)
        if problem:
            skipped.append({"id": str(cid), "reason": problem})
            continue
        sc = c.detected.get("screening") or {}
        if shared is not None:
            # Bacaan bersama: soal menautkan passage_id, teks bacaan TIDAK disalin ke setiap soal
            data = data.model_copy(update={"passage_ja": None})
        elif not data.passage_ja and sc.get("passage_id"):
            # bacaan bersama dari screening (disimpan sekali per job) ikut ke soal agar learner bisa membacanya
            p = import_screening.passage_text(job, sc["passage_id"])
            if p and p.get("role") in ("reading", "text_grammar"):
                from app.services import underline as ul
                data = data.model_copy(update={"passage_ja": ul.plain(p["text"])[:20000]})
        qin = QuestionIn(
            category=data.category, question_type=data.question_type, prompt_ja=data.prompt_ja, stem_ja=data.stem_ja,
            target_text=data.target_text, passage_ja=data.passage_ja,
            options=[{"text_ja": o} for o in data.options], correct_position=data.correct_position,
            difficulty=data.difficulty, tags=tags, verification_status=verification,
            change_note=f"Import dari {doc.original_filename}" + (f" hal. {c.page_number}" if c.page_number else ""),
        )
        q = question_service.create_question(db, user, qin, source_type=SourceType.DOCUMENT, source_document_id=doc.id,
                                             source_page=c.page_number, answer_origin=origin)
        q.folder_id = doc.folder_id  # soal masuk ke folder yang sama dengan dokumennya
        q.source_question_number = (str(c.detected.get("number") or "")[:16]) or None
        if shared is not None:
            q.passage_id, q.question_order = shared.id, c.question_order
        if audio is not None:
            # 聴解: audio master yang dikonfirmasi admin + rentang waktu (tanpa menyalin file audio)
            q.audio_asset_id = audio.id
            q.audio_start_ms, q.audio_end_ms = data.audio_start_ms, data.audio_end_ms
        # Kategori dari AI dengan keyakinan rendah dan belum disentuh user: tandai, jangan dianggap pasti
        q.needs_classification = c.edited is None and c.confidence is not None and c.confidence < CLASSIFY_CONFIDENCE
        _attach_figure(db, user, q, c, doc)
        if data.explanation:
            # Penjelasan dari dokumen sumber (atau hasil edit user) disimpan dengan asal yang jujur
            src_expl = c.detected.get("explanation_from_source")
            question_service.set_text_explanation(
                db, user, q, ExplanationKind.CORRECT_ANSWER, data.explanation,
                origin=ContentOrigin.SOURCE if data.explanation == src_expl else ContentOrigin.USER)
        c.review_status, c.reviewed_at, c.question_id = ReviewStatus.APPROVED, datetime.now(UTC), q.id
        created.append(q.id)
        _maybe_complete(db, job)
    record_ids: list[uuid.UUID] = []
    if created:
        audit.record(db, "import.approved", user.id, "extraction_job", None, meta={"count": len(created)})
        # Save hasil review = masuk Question Bank (Resources Studio), satu record per materi file sumber
        from app.services import question_bank_service as qb
        db.flush()
        for qid in created:
            res = qb.attach_question(db, user.id, db.get(Question, qid), "import_review")
            if res["record_id"] and res["record_id"] not in record_ids:
                record_ids.append(res["record_id"])
    return ApproveOut(approved=len(created), question_ids=created, skipped=skipped, record_ids=record_ids)


def candidate_figure(db: Session, user: User, cid: uuid.UUID) -> bytes:
    """PNG potongan gambar soal untuk pratinjau di layar review."""
    c, _, doc = _own_candidate(db, user, cid)
    box = c.detected.get("figure_box")
    if not box or not c.page_number:
        raise _err(404, "no_figure", "Soal ini tidak punya gambar")
    try:
        return crop_png(_load_bytes(doc), doc.mime_type, c.page_number, box)
    except FigureError as e:
        raise _err(422, "figure_failed", str(e)) from e


def _attach_figure(db: Session, user: User, q: Question, c: ExtractedQuestion, doc: Document) -> None:
    """Simpan potongan gambar soal ke Media Library (folder dokumen) dan penjelasan isinya."""
    data, _ = _candidate_data(c)
    if data is None:
        return
    box = c.detected.get("figure_box")
    if data.include_figure and box and c.page_number:
        try:
            png = crop_png(_load_bytes(doc), doc.mime_type, c.page_number, box)
        except FigureError as e:
            log.warning("figure crop gagal untuk kandidat %s: %s", c.id, e)
            png = None
        if png:
            from app.models import MediaAsset
            from app.models.enums import MediaKind
            backend = get_settings().resolved_storage_backend
            name = f"{doc.original_filename.rsplit('.', 1)[0]}-hal{c.page_number}-{c.detected.get('number') or c.sequence_no}.png"
            key = get_storage(backend).put(user.id, name, png, prefix=media_prefix(user.id))
            title = f"Gambar {c.detected.get('section') or ''} {c.detected.get('number') or ''} hal. {c.page_number}".replace("  ", " ")
            asset = MediaAsset(owner_id=user.id, folder_id=doc.folder_id, kind=MediaKind.IMAGE, title=title.strip()[:160],
                               filename=name[:255], mime_type="image/png", size_bytes=len(png), storage_backend=backend,
                               storage_key=key, note=f"Dipotong otomatis dari {doc.original_filename}"[:255])
            db.add(asset)
            db.flush()
            q.image_asset_id = asset.id
    if data.figure_description:
        src = c.detected.get("figure_description_id")
        origin = ContentOrigin.AI_GENERATED if data.figure_description == src else ContentOrigin.USER
        db.add(QuestionExplanation(
            question_id=q.id, kind=ExplanationKind.IMAGE_DESCRIPTION, language="id",
            content={"text": data.figure_description}, origin=origin, created_by=user.id,
            verification_status=VerificationStatus.NEEDS_REVIEW if origin == ContentOrigin.AI_GENERATED else VerificationStatus.VERIFIED,
            llm_model=c.detected.get("_model") if origin == ContentOrigin.AI_GENERATED else None))


def reject(db: Session, user: User, ids: list[uuid.UUID]) -> int:
    n = 0
    for cid in ids:
        c, job, _ = _own_candidate(db, user, cid)
        if c.review_status == ReviewStatus.PENDING:
            c.review_status, c.reviewed_at = ReviewStatus.REJECTED, datetime.now(UTC)
            n += 1
            _maybe_complete(db, job)
    return n


def _maybe_complete(db: Session, job: ExtractionJob) -> None:
    db.flush()
    if job.status != JobStatus.AWAITING_REVIEW:
        return
    pending = db.scalar(select(func.count()).select_from(ExtractedQuestion).where(
        ExtractedQuestion.job_id == job.id, ExtractedQuestion.review_status == ReviewStatus.PENDING))
    if pending == 0:
        job.status = JobStatus.COMPLETED
