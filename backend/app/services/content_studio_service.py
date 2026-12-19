"""Content Studio (admin only): kurasi, review, dan penerbitan materi belajar.

Content Studio tidak punya penyimpanan sendiri. Ia memakai:
- documents / media_assets (file asli di object storage S3, metadata di PostgreSQL),
- extraction_jobs dan transcription_jobs (proses asynchronous yang sudah ada, status dan progres nyata),
- learning_materials (+ learning_material_assets untuk paket multi-file) sebagai satu unit materi.

Aturan:
- Hanya admin pemilik materi yang bisa mengubahnya (scope owner_id = admin, anti-IDOR: materi lain = 404).
- Upload dan worker TIDAK PERNAH menerbitkan otomatis. Publish hanya lewat endpoint ini, setelah publish gate lolos.
- Tahap (stage) dihitung dari data nyata, bukan angka buatan.
- Setiap aksi admin dicatat di audit_logs.
"""
import uuid
from collections import Counter
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import (
    Document,
    ExtractedQuestion,
    ExtractionJob,
    MediaAsset,
    MediaFolder,
    TranscriptionJob,
    User,
)
from app.models.enums import ImportTarget, JobStatus, ReviewStatus, TranscriptionStatus
from app.models.learning_material import LearningMaterial, LearningMaterialAsset
from app.schemas.content_studio import (
    AttachIn,
    FileOption,
    GateCheck,
    ProcessIn,
    ProcessOut,
    ProcessStarted,
    StudioDetail,
    StudioItem,
    StudioJob,
    StudioList,
    StudioPatch,
    StudioSummary,
)
from app.schemas.learning_materials import MaterialOut
from app.services import audit
from app.services import learning_material_service as lms

STAGES = ("uploaded", "processing", "failed", "needs_review", "ready_to_publish", "published", "unpublished", "archived")
EXTRACTION_ACTIVE = {JobStatus.QUEUED, JobStatus.EXTRACTING, JobStatus.DETECTING, JobStatus.STRUCTURING,
                     JobStatus.ENRICHING}
TRANSCRIPTION_ACTIVE = {TranscriptionStatus.QUEUED, TranscriptionStatus.EXTRACTING, TranscriptionStatus.TRANSCRIBING,
                        TranscriptionStatus.SEGMENTING}


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def stage_of(m: LearningMaterial, out: MaterialOut) -> tuple[str, str | None]:
    """Tahap siklus: UPLOADED -> PROCESSING -> NEEDS_REVIEW -> READY_TO_PUBLISH -> PUBLISHED (+ FAILED, UNPUBLISHED,
    ARCHIVED). Status terbit hanya berubah lewat aksi admin. Proses/review dibaca dari job dan isi yang ada."""
    if m.publish_status == "archived":
        return "archived", None
    if m.publish_status == "published":
        return "published", None
    if out.status == "processing":
        return "processing", out.status_reason
    if out.status == "failed":
        return "failed", out.status_reason
    if out.status == "needs_review":
        return "needs_review", out.status_reason
    if out.status == "not_processed":
        return "uploaded", out.status_reason
    return ("unpublished" if m.publish_status == "unpublished" else "ready_to_publish"), None


def _pending_review(db: Session, mats: list[LearningMaterial], facts) -> dict[uuid.UUID, int]:
    """Jumlah kandidat soal hasil ekstraksi yang belum ditinjau, per materi (dokumen utama + dokumen paket).
    Hanya job ekstraksi terbaru per dokumen yang dihitung."""
    per_doc: dict[uuid.UUID, list[uuid.UUID]] = {}
    for m in mats:
        docs = [m.document_id] if m.document_id else []
        docs += [la.document_id for la in facts.pkg.get(m.id, []) if la.document_id]
        for d in docs:
            per_doc.setdefault(d, []).append(m.id)
    if not per_doc:
        return {}
    latest = select(ExtractionJob.id, ExtractionJob.document_id).where(
        ExtractionJob.document_id.in_(list(per_doc)), ExtractionJob.target == ImportTarget.QUESTIONS
    ).distinct(ExtractionJob.document_id).order_by(ExtractionJob.document_id, ExtractionJob.created_at.desc()).subquery()
    out: dict[uuid.UUID, int] = {}
    for doc_id, n in db.execute(
            select(latest.c.document_id, func.count()).join(ExtractedQuestion, ExtractedQuestion.job_id == latest.c.id)
            .where(ExtractedQuestion.review_status == ReviewStatus.PENDING).group_by(latest.c.document_id)):
        for mid in per_doc.get(doc_id, []):
            out[mid] = out.get(mid, 0) + n
    return out


def _item(m: LearningMaterial, out: MaterialOut, pending: int = 0, counts: dict[str, int] | None = None) -> StudioItem:
    stage, reason = stage_of(m, out)
    if pending and stage in ("uploaded", "ready_to_publish", "unpublished"):
        stage, reason = "needs_review", f"{pending} extracted question(s) are waiting for review."
    counts = {k: v for k, v in (counts or {}).items() if v}
    targets = list(m.target_categories or [])
    outside = sum(v for k, v in counts.items() if targets and k not in targets)
    return StudioItem(
        target_categories=targets, category_mode="selected" if targets else "auto", category_counts=counts,
        out_of_scope_count=outside,
        level_source="admin" if m.jlpt_level else ("folder" if out.jlpt_level else None),
        id=m.id, title=out.title, description=m.description, category=out.category,
        category_source="admin" if m.category else ("detected" if out.category else None),
        jlpt_level=out.jlpt_level, language=m.language, source_note=m.source_note, file_type=out.file_type,
        is_package=out.package_count > 0, package_count=out.package_count, publish_status=m.publish_status,
        stage=stage, stage_reason=reason, question_count=out.question_count, gradable_count=out.gradable_count,
        views=list(out.views), folder_path=out.folder_path, updated_at=out.updated_at, published_at=m.published_at)


def _admin_materials(db: Session, admin: User) -> list[LearningMaterial]:
    lms.sync(db, admin)
    return list(db.scalars(select(LearningMaterial).where(
        LearningMaterial.owner_id == admin.id, ~lms._package_children())))


def list_items(db: Session, admin: User, *, stage: str | None = None, file_type: str | None = None,
               category: str | None = None, level: str | None = None, q: str | None = None) -> StudioList:
    mats = _admin_materials(db, admin)
    facts = lms._Facts(db, admin, mats, include_unverified=False)
    folders = lms._folders(db, admin)
    pending = _pending_review(db, mats, facts)
    from app.models.question_bank import QuestionBankRecord
    saved = dict(db.execute(select(QuestionBankRecord.material_id, QuestionBankRecord.id).where(
        QuestionBankRecord.material_id.in_([m.id for m in mats]))).all()) if mats else {}
    items = []
    for m in mats:
        out = lms._out(m, facts, folders)
        if out is not None:
            it = _item(m, out, pending.get(m.id, 0), facts.category_counts(m, gradable=False))
            it.question_bank_id = saved.get(m.id)
            items.append(it)
    # Ringkasan dihitung sebelum filter agar kartu dashboard selalu menampilkan angka total yang sebenarnya
    summary = StudioSummary(total=len(items), by_stage=dict(Counter(i.stage for i in items)))
    needle = (q or "").strip().lower()
    if needle:
        items = [i for i in items if needle in i.title.lower() or needle in (i.folder_path or "").lower()
                 or needle in (i.source_note or "").lower()]
    if stage:
        items = [i for i in items if i.stage == stage]
    if file_type == "package":
        items = [i for i in items if i.is_package]
    elif file_type:
        items = [i for i in items if i.file_type == file_type]
    if category:
        items = [i for i in items if i.category == category or category in i.target_categories
                 or i.category_counts.get(category)]
    if level == "unassigned":
        items = [i for i in items if not i.jlpt_level]
    elif level and level.isdigit():
        items = [i for i in items if i.jlpt_level == int(level)]
    items.sort(key=lambda i: i.updated_at, reverse=True)
    return StudioList(items=items, total=len(items), summary=summary)


def own_material(db: Session, admin: User, mid: uuid.UUID) -> LearningMaterial:
    m = db.get(LearningMaterial, mid)
    if m is None or m.owner_id != admin.id:
        raise _err(404, "not_found", "Content not found")
    return m


def _extraction_stage(j: ExtractionJob) -> tuple[str | None, str | None]:
    """Tahap nyata job ekstraksi dari unit-unitnya: engine (Local OCR / AI / text layer) dan halaman yang selesai.
    Mengembalikan (stage_message, error) dengan error berisi halaman yang gagal bila ada."""
    units = list(j.pages or [])
    if not units:
        return None, None
    active = j.status in EXTRACTION_ACTIVE
    ocr = [u for u in units if u.get("method") == "local_ocr"]
    done = sum(1 for u in units if u.get("status") != "pending")
    failed = [u for u in units if u.get("status") == "failed"]
    if ocr:
        engine = f"Local OCR ({j.ocr_engine})" if j.ocr_engine else "Local OCR"
        ocr_done = sum(1 for u in ocr if u.get("status") != "pending")
        msg = (f"{engine}: {ocr_done}/{len(ocr)} scanned page(s) read" if active
               else f"{engine} read {sum(1 for u in ocr if u.get('status') == 'done')} of {len(ocr)} scanned page(s). "
                    "No external AI API was used.")
    elif j.engine == "ai":
        msg = f"AI extraction ({j.llm_provider or 'AI'}): {done}/{len(units)} part(s)" if active else None
    else:
        msg = f"Text layer: {done}/{len(units)} part(s)" if active else None
    err = None
    if failed and not active:
        pages = sorted({p for u in failed for p in (u.get("pages") or [])})
        reason = failed[0].get("error") or "failed"
        err = f"{len(failed)} part(s) failed" + (f" (page {', '.join(map(str, pages[:10]))})" if pages else "") + f": {reason}"
    return msg, err


def _jobs(db: Session, m: LearningMaterial, files) -> list[StudioJob]:
    out: list[StudioJob] = []
    for f in files:
        if f.source == "document":
            j = db.scalar(select(ExtractionJob).where(ExtractionJob.document_id == f.file_id,
                                                      ExtractionJob.target == ImportTarget.QUESTIONS)
                          .order_by(ExtractionJob.created_at.desc()).limit(1))
            if j is None:
                continue
            pending = db.scalar(select(func.count()).select_from(ExtractedQuestion).where(
                ExtractedQuestion.job_id == j.id, ExtractedQuestion.review_status == ReviewStatus.PENDING)) or 0
            msg, err = _extraction_stage(j)
            out.append(StudioJob(
                id=j.id, kind="extraction", file_id=f.file_id, file_title=f.title,
                status=j.status.value if hasattr(j.status, "value") else str(j.status), progress=j.progress_pct,
                stage_message=msg, error=j.error_message or err, pending_review=pending, created_at=j.created_at,
                finished_at=j.finished_at, retryable=False))
        else:
            j = db.scalar(select(TranscriptionJob).where(TranscriptionJob.media_id == f.file_id)
                          .order_by(TranscriptionJob.created_at.desc()).limit(1))
            if j is None:
                continue
            st = j.status.value if hasattr(j.status, "value") else str(j.status)
            out.append(StudioJob(
                id=j.id, kind="transcription", file_id=f.file_id, file_title=f.title, status=st, progress=j.progress,
                stage_message=j.stage_message, error=j.error_message, created_at=j.created_at,
                finished_at=j.completed_at,
                retryable=j.status in (TranscriptionStatus.FAILED, TranscriptionStatus.CANCELLED)))
    return out


def _checklist(item: StudioItem, jobs: list[StudioJob]) -> list[GateCheck]:
    active = [j for j in jobs if (j.kind == "extraction" and j.status in {s.value for s in EXTRACTION_ACTIVE})
              or (j.kind == "transcription" and j.status in {s.value for s in TRANSCRIPTION_ACTIVE})]
    pending = sum(j.pending_review for j in jobs)
    failed = [j for j in jobs if j.status == "failed"]
    unverified = max(0, item.question_count - item.gradable_count)
    return [
        GateCheck(id="content", ok=bool(item.views), blocking=True,
                  message="Learnable content is available (questions with a verified key, page text, or transcript)."
                  if item.views else "No learnable content yet. Process the file, then review the result."),
        GateCheck(id="processing", ok=not active, blocking=True,
                  message="No processing job is running." if not active
                  else f"{len(active)} processing job(s) still running. Wait until they finish."),
        GateCheck(id="review", ok=pending == 0, blocking=True,
                  message="All extracted questions have been reviewed." if pending == 0
                  else f"{pending} extracted question(s) are still waiting for review."),
        GateCheck(id="failed", ok=not failed, blocking=False,
                  message="No failed job." if not failed
                  else f"{len(failed)} job(s) failed. Retry them or make sure the material is complete without them."),
        GateCheck(id="answer_keys", ok=unverified == 0, blocking=False,
                  message="Every question has a verified answer key." if unverified == 0
                  else f"{unverified} question(s) have no verified answer key. Learners will not get them in graded "
                       "sessions until a key is verified."),
        GateCheck(id="title", ok=True, blocking=False, message="Title is set."),
        GateCheck(id="categories", ok=True, blocking=False,
                  message=(f"Target categories: {', '.join(item.target_categories)}." if item.target_categories
                           else "Auto-detect: all five categories (kanji, vocabulary, grammar, reading, listening) "
                                "are detected from the content.")),
        GateCheck(id="scope", ok=item.out_of_scope_count == 0, blocking=False,
                  message="Every question matches the selected categories." if item.out_of_scope_count == 0
                  else f"{item.out_of_scope_count} question(s) fall outside the selected categories. Check them "
                       "before publishing (they are not removed automatically)."),
        # Level JLPT menentukan grup Media Library (N5-N1). Tanpa level yang dikonfirmasi, materi tidak boleh terbit.
        GateCheck(id="level", ok=bool(item.jlpt_level), blocking=True,
                  message=f"JLPT level N{item.jlpt_level} is set. After publishing it appears in Media Library under "
                          f"JLPT N{item.jlpt_level}." if item.jlpt_level
                  else "No JLPT level. Choose N5 to N1 before publishing (levels are never guessed from file names)."),
    ]


def _screening_checks(db: Session, admin: User, files) -> list[GateCheck]:
    """Publish gate screening JLPT:
    - pages: setiap halaman dokumen sudah diproses, atau gagal/terlewat tapi di-acknowledge admin (blocking);
    - listening_audio: soal 聴解 wajib punya audio. Paket tanpa audio padahal ada soal 聴解, atau soal 聴解 tersimpan
      tanpa audio, memblokir publish;
    - screening: jumlah soal yang masih punya review flag (informasi, tidak memblokir)."""
    from app.models import Question
    from app.models.enums import Category
    from app.services import import_screening
    out: list[GateCheck] = []
    doc_ids = [f.file_id for f in files if f.source == "document"]
    has_audio = any(f.source == "media" and f.file_type in ("audio", "video") for f in files)
    blocking_pages: list[str] = []
    listening_pending = 0
    open_flags = 0
    for f in files:
        if f.source != "document":
            continue
        j = db.scalar(select(ExtractionJob).where(ExtractionJob.document_id == f.file_id,
                                                  ExtractionJob.target == ImportTarget.QUESTIONS)
                      .order_by(ExtractionJob.created_at.desc()).limit(1))
        if j is None or j.status in EXTRACTION_ACTIVE or j.status == JobStatus.CANCELLED:
            continue
        doc = db.get(Document, f.file_id)
        man = import_screening.manifest(j, doc) if doc is not None and j.pages else None
        if man and man["blocking_pages"]:
            pages = man["blocking_pages"]
            blocking_pages.append(f"{f.title}: page {', '.join(map(str, pages[:12]))}" + ("…" if len(pages) > 12 else ""))
        for c in db.scalars(select(ExtractedQuestion).where(ExtractedQuestion.job_id == j.id,
                                                            ExtractedQuestion.review_status == ReviewStatus.PENDING)):
            sc = (c.detected or {}).get("screening") or {}
            resolved = set(sc.get("resolved") or [])
            if any(fl.get("severity") == "review" and fl.get("code") not in resolved for fl in sc.get("flags") or []):
                open_flags += 1
            if sc.get("group") == "listening":
                listening_pending += 1
    if doc_ids:
        out.append(GateCheck(
            id="pages", ok=not blocking_pages, blocking=True,
            message="Every page of the document was screened (blank pages are accounted for)." if not blocking_pages
            else "Some pages failed or were not processed: " + "; ".join(blocking_pages)
                 + ". Re-run them or acknowledge them in the import review before publishing."))
    no_audio_q = db.scalar(select(func.count()).select_from(Question).where(
        Question.source_document_id.in_(doc_ids), Question.deleted_at.is_(None), Question.owner_id == admin.id,
        Question.category == Category.LISTENING, Question.audio_asset_id.is_(None))) if doc_ids else 0
    listening_saved = db.scalar(select(func.count()).select_from(Question).where(
        Question.source_document_id.in_(doc_ids), Question.deleted_at.is_(None), Question.owner_id == admin.id,
        Question.category == Category.LISTENING)) if doc_ids else 0
    if listening_pending or listening_saved:
        ok = has_audio and not no_audio_q
        msg = ("Every saved listening (聴解) question is linked to its audio." if ok
               else ("This package has listening (聴解) questions but no audio file. Attach the audio before "
                     "publishing." if not has_audio
                     else f"{no_audio_q} saved listening (聴解) question(s) have no linked audio. Link the audio and "
                          "time range before publishing."))
        out.append(GateCheck(id="listening_audio", ok=ok, blocking=True, message=msg))
    if doc_ids:
        out.extend(_passage_checks(db, admin, doc_ids))
    if open_flags:
        out.append(GateCheck(id="screening", ok=False, blocking=False,
                             message=f"{open_flags} question(s) still have screening warnings (section, underline, "
                                     "audio link or OCR). Check them in the import review."))
    return out


def _passage_checks(db: Session, admin: User, doc_ids: list) -> list[GateCheck]:
    """Bacaan bersama 読解: soal tersimpan wajib tertaut ke bacaan yang ada dan sudah direview (blocking)."""
    from app.models import Question, ReadingPassage
    bad = db.scalar(select(func.count()).select_from(Question)
                    .outerjoin(ReadingPassage, ReadingPassage.id == Question.passage_id)
                    .where(Question.source_document_id.in_(doc_ids), Question.deleted_at.is_(None),
                           Question.owner_id == admin.id, Question.passage_id.is_not(None),
                           (ReadingPassage.id.is_(None)) | (ReadingPassage.deleted_at.is_not(None))
                           | (ReadingPassage.review_status != "reviewed"))) or 0
    total = db.scalar(select(func.count()).select_from(ReadingPassage).where(
        ReadingPassage.source_document_id.in_(doc_ids), ReadingPassage.deleted_at.is_(None),
        ReadingPassage.owner_id == admin.id)) or 0
    if not total and not bad:
        return []
    open_ = db.scalar(select(func.count()).select_from(ReadingPassage).where(
        ReadingPassage.source_document_id.in_(doc_ids), ReadingPassage.deleted_at.is_(None),
        ReadingPassage.owner_id == admin.id, ReadingPassage.review_status != "reviewed")) or 0
    if bad:
        msg = (f"{bad} saved reading (読解) question(s) point to a shared passage that is missing or not reviewed. "
               "Review the passage in the import review before publishing.")
    elif open_:
        msg = f"All saved questions use reviewed passages. {open_} of {total} shared passage(s) still need review."
    else:
        msg = f"All {total} shared reading passage(s) were reviewed once and linked to their questions."
    return [GateCheck(id="shared_passages", ok=not bad, blocking=True, message=msg)]


def detail(db: Session, admin: User, mid: uuid.UUID) -> StudioDetail:
    m = own_material(db, admin, mid)
    facts = lms._Facts(db, admin, [m], include_unverified=False)
    out = lms._out(m, facts, lms._folders(db, admin))
    if out is None:
        raise _err(404, "not_found", "The source file of this content was deleted")
    item = _item(m, out, _pending_review(db, [m], facts).get(m.id, 0), facts.category_counts(m, gradable=False))
    from app.services.question_bank_service import record_for_material
    rec = record_for_material(db, m.id)
    item.question_bank_id = rec.id if rec else None
    files = lms.package_files(db, m)
    jobs = _jobs(db, m, files)
    checks = _checklist(item, jobs) + _screening_checks(db, admin, files)
    from app.services import choukai_service
    exam = choukai_service.exam_for_material(db, m)
    ck = choukai_service.gate_check(db, m)
    if ck is not None:
        checks.append(ck)
    elif any(f.source == "media" and f.file_type in ("audio", "video") for f in files) and (
            "listening" in (m.target_categories or []) or m.category == "listening"):
        checks.append(GateCheck(id="choukai_setup", ok=False, blocking=False,
                                message="No Choukai structure yet. Set it up below so learners get Mondai and question "
                                        "navigation, Learning Mode and Exam Mode in Listening Studio."))
    if not m.title:
        checks = [GateCheck(id="title", ok=False, blocking=False, message="No curated title. The file name is used.")
                  if c.id == "title" else c for c in checks]
    can = m.publish_status != "published" and all(c.ok for c in checks if c.blocking)
    by = db.get(User, m.published_by) if m.published_by else None
    return StudioDetail(**item.model_dump(), files=files, jobs=jobs, checklist=checks, can_publish=can,
                        choukai=choukai_service.studio_summary(db, exam) if exam is not None else None,
                        published_by_name=by.display_name if by else None)


def patch(db: Session, admin: User, mid: uuid.UUID, body: StudioPatch) -> LearningMaterial:
    m = own_material(db, admin, mid)
    changed = {}
    level_before = m.jlpt_level
    for f in ("title", "description", "category", "jlpt_level", "language", "source_note", "target_categories"):
        if f in body.model_fields_set:
            v = getattr(body, f)
            if f == "jlpt_level" and v is None and m.publish_status == "published":
                raise _err(409, "level_required", "A published material must keep its JLPT level. Unpublish it first.")
            if f == "target_categories" and v is None:
                continue
            if getattr(m, f) != v:
                setattr(m, f, v)
                changed[f] = v
    if "folder_id" in body.model_fields_set and body.folder_id is not None:
        folder = db.get(MediaFolder, body.folder_id)
        if folder is None or folder.owner_id != admin.id:
            raise _err(404, "folder_not_found", "Folder not found")
        src = db.get(Document, m.document_id) if m.document_id else db.get(MediaAsset, m.media_asset_id)
        if src is not None and src.folder_id != folder.id:
            src.folder_id = folder.id  # hanya relasi folder, file biner tidak disalin/dipindah
            changed["folder_id"] = str(folder.id)
    if changed:
        audit.record(db, "content.metadata_updated", admin.id, "learning_material", str(m.id), meta=changed)
    # Perubahan level materi yang sudah terbit memindahkan grup Media Library: dicatat terpisah agar bisa diaudit
    if "jlpt_level" in changed and m.publish_status == "published":
        audit.record(db, "content.level_changed", admin.id, "learning_material", str(m.id),
                     meta={"from": level_before, "to": m.jlpt_level})
    m.updated_at = datetime.now(UTC) if changed else m.updated_at
    db.flush()
    return m


PROCESS_DOC_ROLES = {"question_document", "answer_key"}
PROCESS_MEDIA_ROLES = {"primary_audio", "video_source"}


def process(db: Session, admin: User, mid: uuid.UUID, body: ProcessIn) -> ProcessOut:
    """Mulai proses untuk file paket yang belum diproses (idempotent, job aktif tidak digandakan).
    Pengiriman job transkripsi ke worker dilakukan endpoint SETELAH commit (dispatch melakukan commit sendiri).
    - dokumen (sumber utama, dokumen soal, kunci jawaban): job ekstraksi Document Import yang sudah ada;
    - audio/video (sumber utama, audio utama, video): transkripsi lewat worker VPS yang sudah ada.
    Kategori target ikut disimpan di meta job ekstraksi. Hasil tetap draft: tidak ada yang terbit otomatis."""
    from app.models import Transcript
    from app.schemas.transcription import TranscriptionCreate
    from app.services import import_service, transcription_service

    m = own_material(db, admin, mid)
    if not body.rights_confirmed:
        raise _err(422, "rights_required", "Confirm that you have the right to use this material for learning.")
    started: list[ProcessStarted] = []
    for f in lms.package_files(db, m):
        if f.source == "document" and (f.role == "primary" or f.role in PROCESS_DOC_ROLES):
            latest = db.scalar(select(ExtractionJob).where(ExtractionJob.document_id == f.file_id,
                                                           ExtractionJob.target == ImportTarget.QUESTIONS)
                               .order_by(ExtractionJob.created_at.desc()).limit(1))
            if latest is not None and latest.status in EXTRACTION_ACTIVE:
                started.append(ProcessStarted(kind="extraction", file_id=f.file_id, job_id=latest.id, status="running"))
                continue
            if latest is not None and latest.status != JobStatus.FAILED and latest.status != JobStatus.CANCELLED:
                started.append(ProcessStarted(kind="extraction", file_id=f.file_id, job_id=latest.id, status="skipped",
                                              message="Already processed"))
                continue
            try:
                with db.begin_nested():
                    job = import_service.start_job(db, admin, f.file_id, use_ai=body.use_ai,
                                                   ai_consent=body.ai_consent, vision=body.vision,
                                                   extraction_mode=body.extraction_mode)
                    meta = dict(job.meta or {})
                    meta["target_categories"] = list(m.target_categories or [])
                    meta["category_mode"] = "selected" if m.target_categories else "auto"
                    meta["jlpt_level"] = m.jlpt_level
                    meta["learning_material_id"] = str(m.id)
                    job.meta = meta
                started.append(ProcessStarted(kind="extraction", file_id=f.file_id, job_id=job.id, status="started"))
            except HTTPException as e:
                msg = e.detail.get("message") if isinstance(e.detail, dict) else str(e.detail)
                started.append(ProcessStarted(kind="extraction", file_id=f.file_id, status="failed", message=msg))
        elif f.source == "media" and (f.role == "primary" or f.role in PROCESS_MEDIA_ROLES):
            if f.file_type not in ("audio", "video"):
                continue
            has_trx = db.scalar(select(Transcript.id).where(Transcript.media_id == f.file_id).limit(1)) is not None
            if has_trx:
                started.append(ProcessStarted(kind="transcription", file_id=f.file_id, status="skipped",
                                              message="Already transcribed"))
                continue
            try:
                with db.begin_nested():
                    job, created = transcription_service.create_job(
                        db, admin, TranscriptionCreate(media_id=f.file_id, language="ja"))
                started.append(ProcessStarted(kind="transcription", file_id=f.file_id, job_id=job.id,
                                              status="started" if created else "running"))
            except HTTPException as e:
                msg = e.detail.get("message") if isinstance(e.detail, dict) else str(e.detail)
                started.append(ProcessStarted(kind="transcription", file_id=f.file_id, status="failed", message=msg))
    n = sum(1 for x in started if x.status == "started")
    if n:
        audit.record(db, "content.process_started", admin.id, "learning_material", str(m.id),
                     meta={"jobs": n, "target_categories": list(m.target_categories or []),
                           "category_mode": "selected" if m.target_categories else "auto"})
    m.updated_at = datetime.now(UTC)
    db.flush()
    return ProcessOut(item=detail(db, admin, m.id), started=started)


def publish(db: Session, admin: User, mid: uuid.UUID, *, waive: frozenset[str] = frozenset()) -> LearningMaterial:
    """waive: id gate blocking yang boleh dilewati pemanggil tepercaya (transfer Question Bank yang sudah dikonfirmasi
    admin, lihat question_bank_service.TRANSFER_WAIVABLE). Content Studio sendiri selalu memanggil tanpa waive."""
    d = detail(db, admin, mid)
    m = own_material(db, admin, mid)
    if m.publish_status == "published":
        return m  # idempotent
    failing = [c.message for c in d.checklist if c.blocking and not c.ok and c.id not in waive]
    waived = [c.id for c in d.checklist if c.blocking and not c.ok and c.id in waive]
    if failing:
        raise HTTPException(422, detail={"code": "publish_gate", "message": "This content is not ready to publish.",
                                         "checks": failing})
    m.publish_status, m.published_at, m.published_by = "published", datetime.now(UTC), admin.id
    audit.record(db, "content.published", admin.id, "learning_material", str(m.id),
                 meta={"title": d.title, "questions": d.gradable_count, "files": len(d.files), "waived": waived})
    db.flush()
    return m


def set_status(db: Session, admin: User, mid: uuid.UUID, action: str) -> LearningMaterial:
    m = own_material(db, admin, mid)
    before = m.publish_status
    if action == "unpublish":
        if before != "published":
            return m
        m.publish_status = "unpublished"
    elif action == "archive":
        m.publish_status = "archived"
    elif action == "restore":
        if before != "archived":
            return m
        m.publish_status = "draft"
    else:
        raise _err(400, "bad_action", "Unknown action")
    if before != m.publish_status:
        audit.record(db, {"unpublish": "content.unpublished", "archive": "content.archived",
                          "restore": "content.restored"}[action], admin.id, "learning_material", str(m.id), meta={"from": before, "to": m.publish_status})
    db.flush()
    return m


def retry(db: Session, admin: User, mid: uuid.UUID) -> int:
    """Ulang transkripsi yang gagal/dibatalkan untuk file materi ini. Idempotent: job yang sudah antre/berjalan
    tidak digandakan. Proses dokumen (ekstraksi) diulang dari Document Import karena memerlukan pilihan mode AI."""
    from app.services import transcription_service
    m = own_material(db, admin, mid)
    n = 0
    for j in _jobs(db, m, lms.package_files(db, m)):
        if j.kind != "transcription" or not j.retryable:
            continue
        try:
            transcription_service.retry_job(db, admin, j.id)
            n += 1
        except HTTPException as e:
            if e.status_code != 409:
                raise
    if n:
        audit.record(db, "content.retry", admin.id, "learning_material", str(m.id), meta={"jobs": n})
    db.flush()
    return n


def _check_file(db: Session, admin: User, source: str, file_id: uuid.UUID):
    if source == "document":
        d = db.get(Document, file_id)
        if d is None or d.owner_id != admin.id or d.deleted_at is not None:
            raise _err(404, "file_not_found", "File not found")
        return d
    a = db.get(MediaAsset, file_id)
    if a is None or a.owner_id != admin.id:
        raise _err(404, "file_not_found", "File not found")
    return a


def attach(db: Session, admin: User, mid: uuid.UUID, body: AttachIn) -> LearningMaterial:
    m = own_material(db, admin, mid)
    _check_file(db, admin, body.source, body.file_id)
    is_doc = body.source == "document"
    if (is_doc and m.document_id == body.file_id) or (not is_doc and m.media_asset_id == body.file_id):
        raise _err(409, "is_primary", "This file is already the main file of this content")
    own_row = db.scalar(select(LearningMaterial).where(
        LearningMaterial.document_id == body.file_id if is_doc else LearningMaterial.media_asset_id == body.file_id))
    if own_row is not None and own_row.publish_status == "published":
        raise _err(409, "file_published", "This file is published as its own material. Unpublish it first.")
    if own_row is not None and db.scalar(select(LearningMaterialAsset.id).where(
            LearningMaterialAsset.material_id == own_row.id).limit(1)) is not None:
        raise _err(409, "file_is_package", "This file is the main file of another package")
    col = LearningMaterialAsset.document_id if is_doc else LearningMaterialAsset.media_asset_id
    existing = db.scalar(select(LearningMaterialAsset).where(LearningMaterialAsset.material_id == m.id,
                                                             col == body.file_id))
    if existing is not None:
        existing.role = body.role  # idempotent: lampirkan ulang hanya memperbarui peran
    else:
        pos = (db.scalar(select(func.max(LearningMaterialAsset.position)).where(
            LearningMaterialAsset.material_id == m.id)) or 0) + 1
        db.execute(insert(LearningMaterialAsset).values(
            id=uuid.uuid4(), material_id=m.id, role=body.role, position=pos, created_by=admin.id,
            **({"document_id": body.file_id} if is_doc else {"media_asset_id": body.file_id})).on_conflict_do_nothing())
    audit.record(db, "content.file_attached", admin.id, "learning_material", str(m.id),
                 meta={"source": body.source, "file_id": str(body.file_id), "role": body.role})
    m.updated_at = datetime.now(UTC)
    db.flush()
    return m


def detach(db: Session, admin: User, mid: uuid.UUID, link_id: uuid.UUID) -> LearningMaterial:
    m = own_material(db, admin, mid)
    la = db.get(LearningMaterialAsset, link_id)
    if la is None or la.material_id != m.id:
        raise _err(404, "not_found", "File link not found")
    meta = {"role": la.role, "file_id": str(la.document_id or la.media_asset_id)}
    db.delete(la)
    m.updated_at = datetime.now(UTC)
    audit.record(db, "content.file_detached", admin.id, "learning_material", str(m.id), meta=meta)
    db.flush()
    return m


def file_options(db: Session, admin: User, mid: uuid.UUID, q: str | None) -> list[FileOption]:
    m = own_material(db, admin, mid)
    linked = {(la.document_id or la.media_asset_id) for la in db.scalars(
        select(LearningMaterialAsset).where(LearningMaterialAsset.material_id == m.id))}
    skip = linked | {m.document_id, m.media_asset_id}
    like = f"%{q.strip()}%" if q and q.strip() else None
    out: list[FileOption] = []
    dstmt = select(Document).where(Document.owner_id == admin.id, Document.deleted_at.is_(None))
    if like:
        dstmt = dstmt.where(Document.original_filename.ilike(like))
    for d in db.scalars(dstmt.order_by(Document.created_at.desc()).limit(100)):
        if d.id not in skip:
            out.append(FileOption(source="document", file_id=d.id, title=d.original_filename,
                                  file_type=lms._file_type(d.mime_type), created_at=d.created_at))
    astmt = select(MediaAsset).where(MediaAsset.owner_id == admin.id)
    if like:
        astmt = astmt.where(or_(MediaAsset.title.ilike(like), MediaAsset.filename.ilike(like)))
    for a in db.scalars(astmt.order_by(MediaAsset.created_at.desc()).limit(100)):
        if a.id not in skip:
            out.append(FileOption(source="media", file_id=a.id, title=a.title,
                                  file_type=lms._file_type(a.mime_type, a.kind), created_at=a.created_at))
    out.sort(key=lambda o: o.created_at, reverse=True)
    return out[:150]


def find_for_file(db: Session, admin: User, source: str, file_id: uuid.UUID) -> LearningMaterial:
    """Materi untuk file yang baru diupload (dipakai wizard import). Mendaftarkan bila belum ada (idempotent)."""
    f = _check_file(db, admin, source, file_id)
    if source == "document":
        lms.register_document(db, f)
        m = db.scalar(select(LearningMaterial).where(LearningMaterial.document_id == file_id))
    else:
        lms.register_media(db, f)
        m = db.scalar(select(LearningMaterial).where(LearningMaterial.media_asset_id == file_id))
    if m is None:
        raise _err(422, "not_learnable", "Images cannot be a main file. Attach them to a package instead.")
    return m
