"""Hapus record Question Bank (admin only) beserta file sumbernya di object storage (S3 Awan).

Aturan pengaman:
- Record yang masih tayang di Learning Material ditolak, kecuali admin mencentang "cabut dulu" (withdraw=true):
  materi di-unpublish lewat jalur transfer yang sama (tercatat), baru dihapus.
- Soal yang masih ada di sesi yang sedang berjalan memblokir penghapusan (learner sedang mengerjakannya, ada aktivitas
  dalam 1 jam terakhir). Sesi in_progress yang sudah ditinggalkan tidak memblokir: ditutup sebagai abandoned
  (jawaban tetap ada di riwayat).
- Baris tabel questions TIDAK dihapus: soal di-soft-delete (deleted_at) supaya riwayat sesi, jawaban, dan bookmark
  tetap utuh. Media Library otomatis ikut berhenti menampilkan record ini.
- File dihapus hanya bila tidak dipakai materi lain atau soal di luar record ini. Dokumen di-soft-delete (deleted_at),
  aset media dihapus barisnya. Object S3 baru dihapus SETELAH transaksi DB berhasil (purge_files dipanggil setelah
  commit). Kegagalan hapus object dicatat dan dilaporkan, data DB tetap konsisten.
- Semua langkah tercatat di audit log (question_bank.deleted + question_bank.files_purged) dengan ringkasan isi.
"""
import logging
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.models import Document, MediaAsset, Question, User
from app.models.enums import ExamStatus
from app.models.learning import Bookmark, ExamSession, ExamSessionQuestion, UserAnswer
from app.models.learning_material import LearningMaterial, LearningMaterialAsset as LMA
from app.models.question_bank import QuestionBankRecord, QuestionBankTransfer
from app.schemas.question_bank import DeleteFile, DeletePreview, TransferIn
from app.services import audit
from app.services import question_bank_service as qb

log = logging.getLogger(__name__)

# Sesi in_progress dianggap masih dikerjakan bila ada aktivitas (mulai atau jawaban) dalam jendela ini.
# Sesi yang lebih lama dari itu ditinggalkan pelajar: tidak memblokir, ditutup sebagai abandoned saat record dihapus.
ACTIVE_SESSION_WINDOW = timedelta(hours=1)


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _question_ids(db: Session, r: QuestionBankRecord) -> list[uuid.UUID]:
    return list(db.scalars(select(Question.id).where(qb._record_question_filter(db, r), Question.deleted_at.is_(None))))


def _files(db: Session, r: QuestionBankRecord, qids: list[uuid.UUID]) -> list[DeleteFile]:
    """File sumber record + apakah masih dipakai di tempat lain (maka tidak dihapus)."""
    if r.kind != "material":
        return []
    m = db.get(LearningMaterial, r.material_id)
    docs = [(m.document_id, "primary")] if m.document_id else []
    media = [(m.media_asset_id, "primary")] if m.media_asset_id else []
    for la in db.scalars(select(LMA).where(LMA.material_id == m.id)):
        (docs if la.document_id else media).append((la.document_id or la.media_asset_id, la.role))
    out: list[DeleteFile] = []
    qset = set(qids)
    for did, role in docs:
        d = db.get(Document, did)
        if d is None or d.deleted_at is not None:
            continue
        other_mat = db.scalar(select(func.count()).select_from(LearningMaterial).where(
            LearningMaterial.document_id == did, LearningMaterial.id != m.id)) or 0
        other_mat += db.scalar(select(func.count()).select_from(LMA).where(
            LMA.document_id == did, LMA.material_id != m.id)) or 0
        other_q = [x for x in db.scalars(select(Question.id).where(Question.source_document_id == did,
                                                                    Question.deleted_at.is_(None))) if x not in qset]
        out.append(DeleteFile(kind="document", id=did, name=d.original_filename, role=role,
                              storage_backend=d.storage_backend, shared=bool(other_mat or other_q)))
    for aid, role in media:
        a = db.get(MediaAsset, aid)
        if a is None:
            continue
        other_mat = db.scalar(select(func.count()).select_from(LearningMaterial).where(
            LearningMaterial.media_asset_id == aid, LearningMaterial.id != m.id)) or 0
        other_mat += db.scalar(select(func.count()).select_from(LMA).where(
            LMA.media_asset_id == aid, LMA.material_id != m.id)) or 0
        other_q = [x for x in db.scalars(select(Question.id).where(
            (Question.audio_asset_id == aid) | (Question.image_asset_id == aid), Question.deleted_at.is_(None)))
            if x not in qset]
        out.append(DeleteFile(kind="media", id=aid, name=a.filename, role=role, storage_backend=a.storage_backend,
                              shared=bool(other_mat or other_q)))
    return out


def _open_sessions(db: Session, qids: list[uuid.UUID]) -> tuple[list[uuid.UUID], list[uuid.UUID]]:
    """Sesi in_progress yang memakai soal ini, dipisah (aktif, ditinggalkan) menurut aktivitas terakhir."""
    last_answer = (select(UserAnswer.exam_session_id.label("sid"), func.max(UserAnswer.answered_at).label("at"))
                   .group_by(UserAnswer.exam_session_id).subquery())
    rows = db.execute(
        select(ExamSession.id, ExamSession.started_at, last_answer.c.at)
        .join(ExamSessionQuestion, ExamSessionQuestion.session_id == ExamSession.id)
        .outerjoin(last_answer, last_answer.c.sid == ExamSession.id)
        .where(ExamSessionQuestion.question_id.in_(qids), ExamSession.status == ExamStatus.IN_PROGRESS)
        .distinct()).all()
    cutoff = datetime.now(UTC) - ACTIVE_SESSION_WINDOW
    active, stale = [], []
    for sid, started, answered in rows:
        (active if max(started, answered or started) >= cutoff else stale).append(sid)
    return active, stale


def preview(db: Session, rid: uuid.UUID) -> DeletePreview:
    r = qb.get_record(db, rid)
    if r.status != "saved":
        raise _err(404, "not_found", "Question Bank record not found")
    rows = qb._rows(db, [r])
    name = rows[0].name if rows else (r.title or "")
    qids = _question_ids(db, r)
    sessions = in_progress = stale_sessions = answers = bookmarks = 0
    if qids:
        sessions = db.scalar(select(func.count(func.distinct(ExamSessionQuestion.session_id)))
                             .where(ExamSessionQuestion.question_id.in_(qids))) or 0
        active, stale = _open_sessions(db, qids)
        in_progress, stale_sessions = len(active), len(stale)
        answers = db.scalar(select(func.count()).select_from(UserAnswer).where(UserAnswer.question_id.in_(qids))) or 0
        bookmarks = db.scalar(select(func.count()).select_from(Bookmark).where(Bookmark.question_id.in_(qids))) or 0
    states = {t.destination: t.status for t in db.scalars(
        select(QuestionBankTransfer).where(QuestionBankTransfer.record_id == r.id))}
    lm_active = states.get("learning_material") in qb.ACTIVE
    blockers, warnings = [], []
    if in_progress:
        blockers.append(f"{in_progress} learner session(s) were active in the last hour and still use these "
                        "questions. Try again after they finish.")
    if stale_sessions:
        warnings.append(f"{stale_sessions} unfinished session(s) have been idle for over an hour. They will be closed "
                        "as abandoned. Their answers stay in learner history.")
    if lm_active:
        warnings.append("This record is live in Learning Materials. It will be withdrawn (unpublished) first.")
    if states.get("media_library") in qb.ACTIVE:
        warnings.append("It is shown in Media Library and will disappear from it.")
    if sessions or answers or bookmarks:
        warnings.append(f"Learner history uses these questions ({sessions} session(s), {answers} answer(s), "
                        f"{bookmarks} bookmark(s)). The question rows are kept hidden so that history stays intact.")
    files = _files(db, r, qids)
    if any(f.shared for f in files):
        warnings.append("Files used by other materials or questions are kept in storage.")
    return DeletePreview(record_id=r.id, name=name, kind=r.kind, question_count=len(qids),
                         learning_material=states.get("learning_material", "not_transferred"),
                         media_library=states.get("media_library", "not_transferred"),
                         sessions=sessions, in_progress_sessions=in_progress, stale_sessions=stale_sessions, answers=answers, bookmarks=bookmarks,
                         files=files, blockers=blockers, warnings=warnings, requires_withdraw=lm_active,
                         can_delete=not blockers)


def delete(db: Session, admin: User, rid: uuid.UUID, *, withdraw: bool) -> tuple[DeletePreview, list[tuple[str, str, str]]]:
    """Hapus di DB (tanpa commit). Mengembalikan (ringkasan, daftar (backend, key, label) object yang harus dipurge
    SETELAH commit)."""
    from app.services import content_studio_service as cs
    pv = preview(db, rid)
    if pv.blockers:
        raise _err(409, "delete_blocked", " ".join(pv.blockers))
    if pv.requires_withdraw and not withdraw:
        raise _err(409, "withdraw_required", "This record is live in Learning Materials. Confirm withdrawing it first.")
    r = qb.get_record(db, rid)
    if pv.requires_withdraw:
        qb.transfer(db, admin, TransferIn(record_ids=[r.id], destination="learning_material", action="withdraw",
                                          idempotency_key=f"delete-{uuid.uuid4().hex}"))
    now = datetime.now(UTC)
    qids = _question_ids(db, r)
    abandoned: list[uuid.UUID] = []
    if qids:
        _, abandoned = _open_sessions(db, qids)
        if abandoned:
            db.execute(update(ExamSession).where(ExamSession.id.in_(abandoned),
                                                 ExamSession.status == ExamStatus.IN_PROGRESS)
                       .values(status=ExamStatus.ABANDONED, submitted_at=now))
        db.execute(update(Question).where(Question.id.in_(qids)).values(deleted_at=now))
    purge: list[tuple[str, str, str]] = []
    m = db.get(LearningMaterial, r.material_id) if r.material_id else None
    if m is not None and m.publish_status == "published":
        cs.set_status(db, db.get(User, m.owner_id), m.id, "unpublish")
    snapshot = pv.model_dump(mode="json", include={"name", "kind", "question_count", "learning_material",
                                                   "media_library", "sessions", "answers", "bookmarks"})
    snapshot["files"] = [{"kind": f.kind, "name": f.name, "shared": f.shared} for f in pv.files]
    audit.record(db, "question_bank.deleted", admin.id, "question_bank_record", str(r.id),
                 meta={**snapshot, "question_ids": [str(q) for q in qids][:500],
                       "material_id": str(m.id) if m else None, "withdrawn": pv.requires_withdraw,
                       "abandoned_sessions": [str(x) for x in abandoned]})
    # Record (+ transfer, revisi, tautan koleksi) dan materi dihapus. Riwayat tetap ada di audit log.
    db.delete(r)
    db.flush()
    if m is not None:
        db.delete(m)
        db.flush()
    for f in pv.files:
        if f.shared:
            continue
        if f.kind == "document":
            d = db.get(Document, f.id)
            if d is not None and d.deleted_at is None:
                d.deleted_at = now
                purge.append((d.storage_backend, d.storage_key, d.original_filename))
        else:
            a = db.get(MediaAsset, f.id)
            if a is not None:
                purge.append((a.storage_backend, a.storage_key, a.filename))
                db.delete(a)
    db.flush()
    return pv, purge


def purge_files(db: Session, admin: User, rid: uuid.UUID, purge: list[tuple[str, str, str]]) -> dict:
    """Dipanggil SETELAH commit penghapusan DB: hapus object di storage. Gagal = dicatat, tidak membatalkan."""
    from app.services.storage import get_storage
    done, failed = [], []
    for backend, key, label in purge:
        try:
            get_storage(backend).delete(key)
            done.append(label)
        except Exception as e:  # noqa: BLE001 storage apa pun yang gagal tidak boleh membatalkan hasil
            log.warning("gagal menghapus object %s (%s) dari storage: %s", label, backend, e)
            failed.append(label)
    if purge:
        audit.record(db, "question_bank.files_purged", admin.id, "question_bank_record", str(rid),
                     meta={"deleted": done, "failed": failed})
    return {"deleted": done, "failed": failed}
