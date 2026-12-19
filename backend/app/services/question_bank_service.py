"""Question Bank (admin): record kanonik hasil Save Content Studio, folder, revisi, dan transfer ke dua tujuan.

Tidak ada salinan soal. Record menautkan learning_materials (materi Content Studio). Isi selalu dibaca dari
questions / documents / media_assets yang sudah ada. Yang ditambahkan hanya organisasi (folder), versi + revisi,
dan status transfer per tujuan:

- learning_material: membuka materi untuk learner di Learning Center. Secara teknis memakai publish gate dan
  publish_status Content Studio yang sudah ada, sehingga semua jalur akses learner (daftar materi, workspace, file
  berizin, sesi belajar) tetap satu sumber kebenaran.
- media_library: proyeksi analitik (snapshot jumlah per level/kategori) untuk dashboard Media Library. Tidak
  membuka akses ke soal.

Transfer idempotent (idempotency key per klik, UNIQUE di question_bank_transfer_events), dicatat di audit_logs,
gagal per item tidak menggagalkan item lain (savepoint per item), dan retry aman. Perubahan sumber setelah
transfer menaikkan versi record dan menandai tujuan OUTDATED sampai admin melakukan re-sync.
"""
import hashlib
import json
import uuid
from collections import Counter
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy import and_, false as sa_false, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.models import Question, User
from app.models.learning_material import LearningMaterial
from app.models.question_bank import (
    DESTINATIONS,
    QuestionBankFolder,
    QuestionBankRecord,
    QuestionBankRevision,
    QuestionBankTransfer,
    QuestionBankTransferEvent,
)
from app.schemas.content_studio import StudioPatch
from app.schemas.question_bank import (
    CATEGORY_ORDER,
    HistoryEntry,
    QBFolder,
    QBFolderIn,
    QBFolderPatch,
    QBHistory,
    QBList,
    QBMoveIn,
    QBQuestionItem,
    QBQuestionList,
    QBRecord,
    QBRecordPatch,
    QBSummary,
    SaveOut,
    TransferIn,
    TransferItemResult,
    TransferOut,
    TransferPreview,
    TransferPreviewItem,
    TransferState,
)
from app.services import audit
from app.services import learning_material_service as lms

GROUPS: dict[str, tuple[str, ...]] = {
    "language_knowledge": ("kanji", "vocabulary"),
    "grammar": ("grammar",),
    "reading": ("reading",),
    "listening": ("listening",),
}
GROUP_OF = {c: g for g, cats in GROUPS.items() for c in cats}
ACTIVE = ("transferred", "outdated")  # status tujuan yang masih menayangkan proyeksi
SAVE_CHECKS = ("content", "processing", "review", "choukai")  # syarat Save ke Question Bank (subset publish gate)


def _err(status: int, code: str, message: str, **extra) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message, **extra})


def groups_of(counts: dict[str, int], targets: list[str] | None = None) -> list[str]:
    present = {GROUP_OF[c] for c, n in counts.items() if n and c in GROUP_OF}
    if not present and targets:
        present = {GROUP_OF[c] for c in targets if c in GROUP_OF}
    return [g for g in GROUPS if g in present]


# ------------------------------------------------------------------ fakta materi (sedikit query untuk banyak record)

class _View:
    """MaterialOut + jumlah per kategori + kandidat yang belum direview untuk sekumpulan materi.
    Fakta dihitung per pemilik materi agar soal draft milik admin pemilik ikut terhitung."""

    def __init__(self, db: Session, mats: list[LearningMaterial]):
        from app.services import content_studio_service as cs
        self.out: dict[uuid.UUID, object] = {}
        self.counts: dict[uuid.UUID, dict[str, int]] = {}
        self.gradable: dict[uuid.UUID, dict[str, int]] = {}
        self.pending: dict[uuid.UUID, int] = {}
        self.files: dict[uuid.UUID, list[str]] = {}
        by_owner: dict[uuid.UUID, list[LearningMaterial]] = {}
        for m in mats:
            by_owner.setdefault(m.owner_id, []).append(m)
        for owner_id, group in by_owner.items():
            owner = db.get(User, owner_id)
            facts = lms._Facts(db, owner, group, include_unverified=False)
            folders = lms._folders(db, owner)
            self.pending.update(cs._pending_review(db, group, facts))
            for m in group:
                o = lms._out(m, facts, folders)
                if o is None:
                    continue
                self.out[m.id] = o
                self.counts[m.id] = {k: v for k, v in facts.category_counts(m, gradable=False).items() if v}
                self.gradable[m.id] = {k: v for k, v in facts.category_counts(m, gradable=True).items() if v}
                names = []
                if m.document_id and m.document_id in facts.docs:
                    names.append(facts.docs[m.document_id].original_filename)
                if m.media_asset_id and m.media_asset_id in facts.assets:
                    names.append(facts.assets[m.media_asset_id].filename)
                for la in facts.pkg.get(m.id, []):
                    if la.document_id and la.document_id in facts.docs:
                        names.append(facts.docs[la.document_id].original_filename)
                    elif la.media_asset_id and la.media_asset_id in facts.assets:
                        names.append(facts.assets[la.media_asset_id].filename)
                self.files[m.id] = names


def _source_ids(db: Session, mats: list[LearningMaterial]) -> dict[uuid.UUID, tuple[list, list]]:
    from app.models.learning_material import LearningMaterialAsset as LMA
    out = {m.id: ([m.document_id] if m.document_id else [], [m.media_asset_id] if m.media_asset_id else [])
           for m in mats}
    if mats:
        for la in db.scalars(select(LMA).where(LMA.material_id.in_(list(out)))):
            (out[la.material_id][0] if la.document_id else out[la.material_id][1]).append(
                la.document_id or la.media_asset_id)
    return out


def _fingerprints(db: Session, mats: list[LearningMaterial]) -> dict[uuid.UUID, str]:
    """Sidik isi per materi: metadata kurasi + (jumlah, waktu ubah terakhir) soal per file sumber. Soal yang dihapus
    (soft delete) juga mengubah updated_at, jadi penghapusan ikut terdeteksi."""
    src = _source_ids(db, mats)
    doc_ids = list({d for ds, _ in src.values() for d in ds})
    med_ids = list({a for _, ms in src.values() for a in ms})
    stats: dict[str, list] = {}
    for col, ids, tag in ((Question.source_document_id, doc_ids, "d"), (Question.audio_asset_id, med_ids, "m")):
        if not ids:
            continue
        rows = db.execute(select(col, func.count().filter(Question.deleted_at.is_(None)), func.max(Question.updated_at))
                          .where(col.in_(ids)).group_by(col))
        for sid, n, mx in rows:
            stats[f"{tag}:{sid}"] = [n, mx.isoformat() if mx else None]
    if doc_ids:
        # Bacaan bersama 読解: edit bacaan sekali mengubah isi semua soalnya
        from app.models import ReadingPassage
        rows = db.execute(select(ReadingPassage.source_document_id, func.count(), func.max(ReadingPassage.updated_at))
                          .where(ReadingPassage.source_document_id.in_(doc_ids), ReadingPassage.deleted_at.is_(None))
                          .join(Question, Question.passage_id == ReadingPassage.id)
                          .group_by(ReadingPassage.source_document_id))
        for sid, n, mx in rows:
            stats[f"p:{sid}"] = [n, mx.isoformat() if mx else None]
    if med_ids:
        # Paket Choukai: teks soal, pembahasan, kunci, dan rentang klip hidup di choukai_questions
        from app.models.choukai import ChoukaiExam, ChoukaiQuestion
        rows = db.execute(select(ChoukaiExam.media_id, func.count(ChoukaiQuestion.id), func.max(ChoukaiQuestion.updated_at),
                                 func.max(ChoukaiExam.status))
                          .join(ChoukaiQuestion, ChoukaiQuestion.exam_id == ChoukaiExam.id)
                          .where(ChoukaiExam.media_id.in_(med_ids)).group_by(ChoukaiExam.media_id))
        for sid, n, mx, st in rows:
            stats[f"c:{sid}"] = [n, mx.isoformat() if mx else None, st]
    out = {}
    for m in mats:
        ds, ms = src[m.id]
        payload = {
            "t": m.title, "l": m.jlpt_level, "c": m.category, "tc": list(m.target_categories or []),
            "d": m.description, "s": m.source_note,
            "q": sorted([[k, stats.get(k)] for k in [f"d:{x}" for x in ds] + [f"m:{x}" for x in ms]]),
            **({"ck": sorted([[f"c:{x}", stats[f"c:{x}"]] for x in ms if f"c:{x}" in stats])}
               if any(f"c:{x}" in stats for x in ms) else {}),
            **({"pk": sorted([[f"p:{x}", stats[f"p:{x}"]] for x in ds if f"p:{x}" in stats])}
               if any(f"p:{x}" in stats for x in ds) else {}),
        }
        out[m.id] = hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()
    return out


def _snapshot(m: LearningMaterial, view: _View) -> dict:
    """Proyeksi untuk tujuan transfer: hanya metadata dan JUMLAH soal siap belajar (berkunci terverifikasi)."""
    o = view.out[m.id]
    counts = view.gradable.get(m.id, {})
    return {
        "title": o.title, "jlpt_level": o.jlpt_level, "category_counts": counts,
        "question_total": sum(counts.values()), "learning_groups": groups_of(counts, m.target_categories),
        "source_note": m.source_note, "file_type": o.file_type,
    }


def _meta(m: LearningMaterial, r: QuestionBankRecord) -> dict:
    return {"name": m.title, "jlpt_level": m.jlpt_level, "target_categories": list(m.target_categories or []),
            "description": m.description, "source_note": m.source_note,
            "folder_id": str(r.folder_id) if r.folder_id else None}


# ------------------------------------------------------------------ revisi + status OUTDATED

def _revise(db: Session, r: QuestionBankRecord, action: str, actor_id: uuid.UUID | None, changes: dict,
            snapshot: dict, *, bump: bool = True) -> None:
    if bump:
        r.version += 1
        # Sumber berubah: tujuan yang sudah menerima versi lama menjadi OUTDATED (re-sync eksplisit)
        for t in db.scalars(select(QuestionBankTransfer).where(QuestionBankTransfer.record_id == r.id,
                                                                QuestionBankTransfer.status == "transferred")):
            if (t.source_version or 0) < r.version:
                t.status = "outdated"
    r.updated_by = actor_id or r.updated_by
    r.updated_at = datetime.now(UTC)
    db.add(QuestionBankRevision(record_id=r.id, version=r.version, action=action, actor_id=actor_id,
                                changes=changes, snapshot=snapshot))


def refresh(db: Session, records: list[QuestionBankRecord], mats: dict[uuid.UUID, LearningMaterial]) -> None:
    """Deteksi perubahan sumber (soal diedit/dihapus, metadata diubah dari Content Studio). Satu revisi
    content_changed per perubahan, versi naik, tujuan yang sudah ditransfer menjadi OUTDATED."""
    fps = _fingerprints(db, [mats[r.material_id] for r in records if r.material_id in mats])
    for r in records:
        fp = fps.get(r.material_id)
        if fp is None or fp == r.content_fingerprint:
            continue
        first = r.content_fingerprint is None
        r.content_fingerprint = fp
        if first:
            continue
        _revise(db, r, "content_changed", None, {"source": ["changed outside Question Bank"]},
                _meta(mats[r.material_id], r))
    db.flush()


# ------------------------------------------------------------------ backfill materi lama yang sudah published

def backfill(db: Session, *, dry_run: bool = False) -> dict:
    """Materi yang sudah published sebelum workflow Question Bank ada: buat record (bila belum) + status transfer
    TRANSFERRED ke Learning Material dan Media Library agar tampilan learner dan Media Library tidak berubah.
    Record yang sudah ada (mis. dibuat saat Save review) tetapi belum pernah punya baris transfer juga dilengkapi.
    Idempotent (UNIQUE material_id dan record_id+destination). dry_run=True hanya menghitung."""
    no_transfer = ~select(QuestionBankTransfer.id).join(
        QuestionBankRecord, QuestionBankRecord.id == QuestionBankTransfer.record_id).where(
        QuestionBankRecord.material_id == LearningMaterial.id).exists()
    missing = list(db.scalars(select(LearningMaterial).where(
        LearningMaterial.publish_status == "published", ~lms._package_children(), no_transfer)))
    report = {"published_without_record": 0, "records_created": 0, "learning_material": 0,
              "media_library": 0, "skipped_no_level": 0, "dry_run": dry_run}
    if not missing:
        return report
    view = _View(db, missing)
    for m in missing:
        if m.id not in view.out:
            continue
        snap = _snapshot(m, view)
        r = record_for_material(db, m.id)
        if r is None:
            report["published_without_record"] += 1
        if not snap["jlpt_level"]:
            report["skipped_no_level"] += 1
        if dry_run:
            report["records_created"] += 1 if r is None else 0
            report["learning_material"] += 1
            continue
        if r is None:
            rid = db.execute(insert(QuestionBankRecord).values(
                id=uuid.uuid4(), material_id=m.id, version=1, saved_by=m.published_by, updated_by=m.published_by,
                saved_at=m.published_at or datetime.now(UTC), provenance=_provenance(db, m, "backfill"))
                .on_conflict_do_nothing().returning(QuestionBankRecord.id)).scalar()
            if rid is None:
                continue
            r = db.get(QuestionBankRecord, rid)
            db.add(QuestionBankRevision(record_id=r.id, version=1, action="backfill", actor_id=m.published_by,
                                        changes={}, snapshot=_meta(m, r)))
            report["records_created"] += 1
        r.content_fingerprint = _fingerprints(db, [m])[m.id]
        for dest in DESTINATIONS:
            if dest == "media_library":  # Media Library disinkron otomatis oleh sync_media_library
                continue
            t = _transfer_row(db, r.id, dest)
            t.status, t.source_version, t.snapshot = "transferred", r.version, snap
            t.transferred_by, t.transferred_at = m.published_by, m.published_at or datetime.now(UTC)
            db.add(QuestionBankTransferEvent(transfer_id=t.id, record_id=r.id, destination=dest, action="backfill",
                                             actor_id=m.published_by, from_status="not_transferred",
                                             to_status="transferred", source_version=r.version))
            report[dest] += 1
    if not dry_run and (report["records_created"] or report["learning_material"]):
        audit.record(db, "question_bank.backfill", None, "question_bank", None, meta=report)
    db.flush()
    return report


def _provenance(db: Session, m: LearningMaterial, origin: str) -> dict:
    from app.models import Document, ExtractionJob, MediaAsset
    from app.models.enums import ImportTarget
    ds, ms = _source_ids(db, [m])[m.id]
    docs = []
    for d in ds:
        doc = db.get(Document, d)
        job = db.scalar(select(ExtractionJob.id).where(ExtractionJob.document_id == d,
                                                       ExtractionJob.target == ImportTarget.QUESTIONS)
                        .order_by(ExtractionJob.created_at.desc()).limit(1))
        docs.append({"id": str(d), "filename": doc.original_filename if doc else None, "sha256": doc.sha256 if doc else None,
                     "storage_key": doc.storage_key if doc else None, "extraction_job_id": str(job) if job else None})
    media = []
    for a in ms:
        asset = db.get(MediaAsset, a)
        media.append({"id": str(a), "filename": asset.filename if asset else None,
                      "storage_key": asset.storage_key if asset else None})
    return {"saved_from": origin, "learning_material_id": str(m.id), "documents": docs, "media": media}


# ------------------------------------------------------------------ Save dari Content Studio

def save_from_studio(db: Session, admin: User, mid: uuid.UUID) -> SaveOut:
    """Save (SAVED) hasil review Content Studio -> record kanonik Question Bank. Idempotent: Save ulang mengembalikan
    record yang sama (UNIQUE material_id), tidak membuat duplikat."""
    from app.services import content_studio_service as cs
    d = cs.detail(db, admin, mid)
    m = cs.own_material(db, admin, mid)
    existing = db.scalar(select(QuestionBankRecord).where(QuestionBankRecord.material_id == m.id))
    if existing is not None:
        # Record sudah dibuat saat Save review ekstraksi. Selama belum pernah ditransfer, Save Content Studio
        # menjadikan isi saat ini sebagai versi tersimpan (tanpa revisi content_changed palsu).
        sent = db.scalar(select(func.count()).select_from(QuestionBankTransfer).where(
            QuestionBankTransfer.record_id == existing.id, QuestionBankTransfer.status != "not_transferred"))
        if not sent:
            existing.content_fingerprint = _fingerprints(db, [m])[m.id]
            db.flush()
        return SaveOut(record_id=existing.id, created=False, version=existing.version)
    failing = [c.message for c in d.checklist if c.id in SAVE_CHECKS and not c.ok]
    if failing:
        raise _err(422, "save_gate", "This content is not ready to be saved to the Question Bank.", checks=failing)
    rid = db.execute(insert(QuestionBankRecord).values(
        id=uuid.uuid4(), material_id=m.id, version=1, saved_by=admin.id, updated_by=admin.id,
        provenance=_provenance(db, m, "content_studio"))
        .on_conflict_do_nothing().returning(QuestionBankRecord.id)).scalar()
    if rid is None:  # balapan dua Save bersamaan: pakai record yang menang
        r = db.scalar(select(QuestionBankRecord).where(QuestionBankRecord.material_id == m.id))
        return SaveOut(record_id=r.id, created=False, version=r.version)
    r = db.get(QuestionBankRecord, rid)
    r.content_fingerprint = _fingerprints(db, [m])[m.id]
    db.add(QuestionBankRevision(record_id=r.id, version=1, action="saved", actor_id=admin.id,
                                changes={"questions": d.question_count}, snapshot=_meta(m, r)))
    audit.record(db, "question_bank.saved", admin.id, "question_bank_record", str(r.id),
                 meta={"material_id": str(m.id), "questions": d.question_count, "title": d.title})
    db.flush()
    return SaveOut(record_id=r.id, created=True, version=1)


def record_for_material(db: Session, mid: uuid.UUID) -> QuestionBankRecord | None:
    return db.scalar(select(QuestionBankRecord).where(QuestionBankRecord.material_id == mid))


# ------------------------------------------------------------------ folder

def _folder_rows(db: Session) -> list[QuestionBankFolder]:
    return list(db.scalars(select(QuestionBankFolder).order_by(func.lower(QuestionBankFolder.name))))


def _paths(folders: list[QuestionBankFolder]) -> dict[uuid.UUID, str]:
    by_id = {f.id: f for f in folders}
    out = {}
    for f in folders:
        names, cur, seen = [], f, set()
        while cur is not None and cur.id not in seen:
            seen.add(cur.id)
            names.insert(0, cur.name)
            cur = by_id.get(cur.parent_id) if cur.parent_id else None
        out[f.id] = " / ".join(names)
    return out


def _descendants(folders: list[QuestionBankFolder], fid: uuid.UUID) -> set[uuid.UUID]:
    kids: dict[uuid.UUID | None, list[uuid.UUID]] = {}
    for f in folders:
        kids.setdefault(f.parent_id, []).append(f.id)
    out, stack = set(), [fid]
    while stack:
        cur = stack.pop()
        if cur in out:
            continue
        out.add(cur)
        stack.extend(kids.get(cur, []))
    return out


def _dup_name(db: Session, parent_id: uuid.UUID | None, name: str, skip: uuid.UUID | None = None) -> bool:
    stmt = select(QuestionBankFolder.id).where(func.lower(QuestionBankFolder.name) == name.lower(),
                                               QuestionBankFolder.parent_id.is_(None) if parent_id is None
                                               else QuestionBankFolder.parent_id == parent_id)
    if skip:
        stmt = stmt.where(QuestionBankFolder.id != skip)
    return db.scalar(stmt.limit(1)) is not None


def create_folder(db: Session, admin: User, body: QBFolderIn) -> QuestionBankFolder:
    if not body.name:
        raise _err(422, "name_required", "Folder name is required")
    if body.parent_id and db.get(QuestionBankFolder, body.parent_id) is None:
        raise _err(404, "folder_not_found", "Parent folder not found")
    if _dup_name(db, body.parent_id, body.name):
        raise _err(409, "folder_exists", "A folder with this name already exists here")
    f = QuestionBankFolder(name=body.name, parent_id=body.parent_id, created_by=admin.id)
    db.add(f)
    db.flush()
    audit.record(db, "question_bank.folder_created", admin.id, "question_bank_folder", str(f.id),
                 meta={"name": f.name, "parent_id": str(f.parent_id) if f.parent_id else None})
    return f


def update_folder(db: Session, admin: User, fid: uuid.UUID, body: QBFolderPatch) -> QuestionBankFolder:
    f = db.get(QuestionBankFolder, fid)
    if f is None:
        raise _err(404, "folder_not_found", "Folder not found")
    before = {"name": f.name, "parent_id": str(f.parent_id) if f.parent_id else None}
    parent = f.parent_id
    if "parent_id" in body.model_fields_set:
        if body.parent_id is not None:
            if db.get(QuestionBankFolder, body.parent_id) is None:
                raise _err(404, "folder_not_found", "Parent folder not found")
            if body.parent_id in _descendants(_folder_rows(db), f.id):
                raise _err(422, "folder_cycle", "A folder cannot be moved inside itself")
        parent = body.parent_id
    name = body.name or f.name
    if _dup_name(db, parent, name, skip=f.id):
        raise _err(409, "folder_exists", "A folder with this name already exists here")
    f.name, f.parent_id = name, parent
    db.flush()
    audit.record(db, "question_bank.folder_updated", admin.id, "question_bank_folder", str(f.id),
                 meta={"from": before, "to": {"name": f.name, "parent_id": str(f.parent_id) if f.parent_id else None}})
    return f


def delete_folder(db: Session, admin: User, fid: uuid.UUID) -> None:
    """Hanya folder kosong (tanpa record dan subfolder) yang bisa dihapus. Record dan file tidak pernah ikut terhapus."""
    f = db.get(QuestionBankFolder, fid)
    if f is None:
        raise _err(404, "folder_not_found", "Folder not found")
    used = db.scalar(select(QuestionBankRecord.id).where(QuestionBankRecord.folder_id == fid).limit(1)) or \
        db.scalar(select(QuestionBankFolder.id).where(QuestionBankFolder.parent_id == fid).limit(1))
    if used is not None:
        raise _err(409, "folder_not_empty", "Move the files and subfolders out of this folder first")
    audit.record(db, "question_bank.folder_deleted", admin.id, "question_bank_folder", str(f.id), meta={"name": f.name})
    db.delete(f)
    db.flush()


# ------------------------------------------------------------------ daftar

def _transfer_states(db: Session, rids: list[uuid.UUID]) -> dict[uuid.UUID, dict[str, TransferState]]:
    out: dict[uuid.UUID, dict[str, TransferState]] = {rid: {d: TransferState(status="not_transferred")
                                                            for d in DESTINATIONS} for rid in rids}
    if rids:
        for t in db.scalars(select(QuestionBankTransfer).where(QuestionBankTransfer.record_id.in_(rids))):
            out[t.record_id][t.destination] = TransferState(
                status=t.status, source_version=t.source_version, transferred_at=t.transferred_at,
                last_error=t.last_error, attempts=t.attempts)
    return out


def _collection_stats(db: Session, rids: list[uuid.UUID]) -> dict[uuid.UUID, tuple[dict[str, int], dict[str, int], datetime | None]]:
    """(jumlah per kategori, jumlah siap dinilai per kategori, waktu ubah terakhir) anggota record koleksi."""
    from app.models import QuestionOption
    from app.models.enums import AnswerOrigin, Category, VerificationStatus
    from app.models.question_bank import QuestionBankRecordQuestion as QBRQ
    out: dict = {rid: ({}, {}, None) for rid in rids}
    if not rids:
        return out
    keyed = select(QuestionOption.id).where(QuestionOption.question_id == Question.id,
                                            QuestionOption.is_correct.is_(True)).exists()
    gradable = and_(Question.verification_status != VerificationStatus.REJECTED,
                    Question.answer_origin.in_([AnswerOrigin.SOURCE_DOCUMENT, AnswerOrigin.USER_VERIFIED]), keyed,
                    or_(Question.category != Category.LISTENING, Question.audio_asset_id.is_not(None)))
    rows = db.execute(select(QBRQ.record_id, Question.category, func.count(), func.count().filter(gradable),
                             func.max(Question.updated_at))
                      .join(Question, Question.id == QBRQ.question_id)
                      .where(QBRQ.record_id.in_(rids), Question.deleted_at.is_(None))
                      .group_by(QBRQ.record_id, Question.category))
    for rid, cat, n, g, mx in rows:
        counts, grad, last = out[rid]
        key = cat.value if hasattr(cat, "value") else str(cat)
        counts[key] = n
        if g:
            grad[key] = g
        out[rid] = (counts, grad, max(last, mx) if last and mx else (last or mx))
    return out


def _owner_names(db: Session, ids: set) -> dict:
    ids = {i for i in ids if i}
    return {u.id: u.display_name for u in db.scalars(select(User).where(User.id.in_(ids)))} if ids else {}


def _rows(db: Session, records: list[QuestionBankRecord]) -> list[QBRecord]:
    mat_ids = [r.material_id for r in records if r.material_id]
    mats = {m.id: m for m in db.scalars(select(LearningMaterial).where(
        LearningMaterial.id.in_(mat_ids)))} if mat_ids else {}
    refresh(db, [r for r in records if r.material_id], mats)
    view = _View(db, list(mats.values()))
    folders = _folder_rows(db)
    paths = _paths(folders)
    states = _transfer_states(db, [r.id for r in records])
    coll = _collection_stats(db, [r.id for r in records if r.kind == "collection"])
    owners = _owner_names(db, {r.owner_id for r in records if r.kind == "collection"})
    out = []
    for r in records:
        if r.kind == "collection":
            counts, grad, last = coll.get(r.id, ({}, {}, None))
            qn = sum(counts.values())
            out.append(QBRecord(
                id=r.id, kind="collection", material_id=None, name=r.title or r.collection_key or "Collection",
                folder_id=r.folder_id, folder_path=paths.get(r.folder_id) if r.folder_id else None,
                jlpt_level=r.jlpt_level, target_categories=[], learning_groups=groups_of(counts),
                category_counts=counts, question_count=qn, gradable_count=sum(grad.values()), pending_review=0,
                review_state="approved" if qn else "empty", file_type="collection", source_files=[],
                description=None, source_note=None, publish_status="collection", version=r.version,
                saved_at=r.saved_at, updated_at=max(r.updated_at, last) if last else r.updated_at,
                transfers=states[r.id], owner_name=owners.get(r.owner_id) if r.owner_id else None,
                system_owned=r.owner_id is None))
            continue
        m = mats.get(r.material_id)
        o = view.out.get(r.material_id)
        if m is None or o is None:
            continue
        counts = view.counts.get(m.id, {})
        pending = view.pending.get(m.id, 0)
        qn = sum(counts.values())
        out.append(QBRecord(
            id=r.id, kind="material", material_id=m.id, name=o.title, folder_id=r.folder_id,
            folder_path=paths.get(r.folder_id) if r.folder_id else None, jlpt_level=o.jlpt_level,
            target_categories=list(m.target_categories or []), learning_groups=groups_of(counts, m.target_categories),
            category_counts=counts, question_count=qn, gradable_count=sum(view.gradable.get(m.id, {}).values()),
            pending_review=pending, review_state="in_review" if pending else ("approved" if qn else "empty"),
            file_type=o.file_type, source_files=view.files.get(m.id, []), description=m.description,
            source_note=m.source_note, publish_status=m.publish_status, version=r.version, saved_at=r.saved_at,
            updated_at=max(r.updated_at, o.updated_at), transfers=states[r.id]))
    return out


SORTS = {
    "updated": (lambda x: x.updated_at, True), "name": (lambda x: x.name.lower(), False),
    "level": (lambda x: (x.jlpt_level or 9, x.name.lower()), False), "questions": (lambda x: x.question_count, True),
}


def list_records(db: Session, *, level: str | None = None, group: str | None = None,
                 folder_id: uuid.UUID | None = None, folder_mode: str | None = None, review: str | None = None,
                 transfer: str | None = None, q: str | None = None, sort: str = "updated", page: int = 1,
                 page_size: int = 20, document_id: uuid.UUID | None = None) -> QBList:
    backfill(db)
    records = list(db.scalars(select(QuestionBankRecord).where(QuestionBankRecord.status == "saved")))
    rows = _rows(db, records)
    if sync_media_library(db, rows=rows)["changed"]:
        states = _transfer_states(db, [x.id for x in rows])
        for x in rows:
            x.transfers = states[x.id]
    # Ringkasan dari SEMUA record (sebelum filter), angka nyata
    lv_q, lv_r, gq = Counter(), Counter(), Counter()
    for x in rows:
        if x.jlpt_level:
            lv_q[str(x.jlpt_level)] += x.question_count
            lv_r[str(x.jlpt_level)] += 1
        for c, n in x.category_counts.items():
            gq[GROUP_OF.get(c, c)] += n
    summary = QBSummary(
        total_records=len(rows), total_questions=sum(x.question_count for x in rows), levels=dict(lv_q),
        level_records=dict(lv_r), groups=dict(gq), in_review=sum(1 for x in rows if x.review_state == "in_review"),
        ready_to_transfer=sum(1 for x in rows if x.review_state == "approved" and x.jlpt_level and any(
            s.status in ("not_transferred", "failed", "outdated") for s in x.transfers.values())),
        unassigned_level=sum(1 for x in rows if not x.jlpt_level),
        unlinked_questions=len(unlinked_question_ids(db)))
    folders = _folder_rows(db)
    paths = _paths(folders)
    per_folder_r, per_folder_q = Counter(), Counter()
    for x in rows:
        if x.folder_id:
            for fid in _ancestors(folders, x.folder_id):
                per_folder_r[fid] += 1
                per_folder_q[fid] += x.question_count
    folder_out = [QBFolder(id=f.id, parent_id=f.parent_id, name=f.name, path=paths[f.id],
                           record_count=per_folder_r[f.id], question_count=per_folder_q[f.id]) for f in folders]
    # Filter
    needle = (q or "").strip().lower()
    if needle:
        rows = [x for x in rows if needle in x.name.lower() or needle in (x.folder_path or "").lower()
                or any(needle in f.lower() for f in x.source_files) or needle in (x.source_note or "").lower()]
    if document_id is not None:
        from app.models.learning_material import LearningMaterialAsset as LMA
        mids = set(db.scalars(select(LearningMaterial.id).where(LearningMaterial.document_id == document_id))) | \
            set(db.scalars(select(LMA.material_id).where(LMA.document_id == document_id)))
        rows = [x for x in rows if x.material_id in mids]
    if level == "unassigned":
        rows = [x for x in rows if not x.jlpt_level]
    elif level and level.isdigit():
        rows = [x for x in rows if x.jlpt_level == int(level)]
    if group:
        rows = [x for x in rows if group in x.learning_groups]
    if folder_mode == "none":
        rows = [x for x in rows if not x.folder_id]
    elif folder_id:
        inside = _descendants(folders, folder_id)
        rows = [x for x in rows if x.folder_id in inside]
    if review:
        rows = [x for x in rows if x.review_state == review]
    if transfer:
        dest, _, st = transfer.partition(":")
        rows = [x for x in rows if dest in x.transfers and x.transfers[dest].status == st]
    key, rev = SORTS.get(sort, SORTS["updated"])
    rows.sort(key=key, reverse=rev)
    total = len(rows)
    start = (page - 1) * page_size
    return QBList(items=rows[start:start + page_size], total=total, page=page, page_size=page_size,
                  summary=summary, folders=folder_out)


def _ancestors(folders: list[QuestionBankFolder], fid: uuid.UUID) -> list[uuid.UUID]:
    by_id = {f.id: f for f in folders}
    out, cur, seen = [], by_id.get(fid), set()
    while cur is not None and cur.id not in seen:
        seen.add(cur.id)
        out.append(cur.id)
        cur = by_id.get(cur.parent_id) if cur.parent_id else None
    return out


def get_record(db: Session, rid: uuid.UUID) -> QuestionBankRecord:
    r = db.get(QuestionBankRecord, rid)
    if r is None:
        raise _err(404, "not_found", "Question Bank record not found")
    return r


def record_out(db: Session, rid: uuid.UUID) -> QBRecord:
    rows = _rows(db, [get_record(db, rid)])
    if not rows:
        raise _err(404, "source_missing", "The source of this record was deleted")
    return rows[0]


# ------------------------------------------------------------------ edit / update + revisi

def update_record(db: Session, admin: User, rid: uuid.UUID, body: QBRecordPatch) -> QBRecord:
    """Edit metadata. Nama, level, kategori target, deskripsi, sumber ditulis ke materi Content Studio yang sama
    (satu sumber kebenaran). File biner dan soal asli tidak disentuh. Setiap perubahan = satu revisi + versi naik."""
    from app.services import content_studio_service as cs
    r = get_record(db, rid)
    if r.kind == "collection":
        return _update_collection(db, admin, r, body)
    m = db.get(LearningMaterial, r.material_id)
    owner = db.get(User, m.owner_id)
    before = _meta(m, r)
    fields = {"name": "title", "jlpt_level": "jlpt_level", "target_categories": "target_categories",
              "description": "description", "source_note": "source_note"}
    patch = {dst: getattr(body, src) for src, dst in fields.items() if src in body.model_fields_set}
    if "title" in patch and not patch["title"]:
        raise _err(422, "name_required", "Name cannot be empty")
    if patch:
        cs.patch(db, owner, m.id, StudioPatch(**patch))
    if "folder_id" in body.model_fields_set:
        if body.folder_id is not None and db.get(QuestionBankFolder, body.folder_id) is None:
            raise _err(404, "folder_not_found", "Folder not found")
        r.folder_id = body.folder_id
    after = _meta(m, r)
    changes = {k: [before[k], after[k]] for k in after if before[k] != after[k]}
    if not changes:
        return record_out(db, rid)
    content_keys = set(changes) - {"folder_id"}
    _revise(db, r, "metadata_updated" if content_keys else "moved", admin.id, changes, after, bump=bool(content_keys))
    db.flush()
    r.content_fingerprint = _fingerprints(db, [m])[m.id]
    audit.record(db, "question_bank.updated", admin.id, "question_bank_record", str(r.id),
                 meta={"version": r.version, "changes": list(changes)})
    db.flush()
    return record_out(db, rid)


def _collection_meta(r: QuestionBankRecord) -> dict:
    return {"name": r.title, "jlpt_level": r.jlpt_level, "folder_id": str(r.folder_id) if r.folder_id else None}


def _update_collection(db: Session, admin: User, r: QuestionBankRecord, body: QBRecordPatch) -> QBRecord:
    before = _collection_meta(r)
    if "name" in body.model_fields_set:
        if not (body.name or "").strip():
            raise _err(422, "name_required", "Name cannot be empty")
        r.title = body.name.strip()[:160]
    if "jlpt_level" in body.model_fields_set:
        if body.jlpt_level is None and r.jlpt_level is not None and db.scalar(
                select(QuestionBankTransfer.id).where(QuestionBankTransfer.record_id == r.id,
                                                      QuestionBankTransfer.destination == "learning_material",
                                                      QuestionBankTransfer.status.in_(ACTIVE))):
            raise _err(409, "level_required", "This collection is in Learning Materials, so it must keep its JLPT "
                                              "level. Withdraw it from Learning Material first.")
        r.jlpt_level = body.jlpt_level
    if "folder_id" in body.model_fields_set:
        if body.folder_id is not None and db.get(QuestionBankFolder, body.folder_id) is None:
            raise _err(404, "folder_not_found", "Folder not found")
        r.folder_id = body.folder_id
    after = _collection_meta(r)
    changes = {k: [before[k], after[k]] for k in after if before[k] != after[k]}
    if changes:
        content_keys = set(changes) - {"folder_id"}
        _revise(db, r, "metadata_updated" if content_keys else "moved", admin.id, changes, after,
                bump=bool(content_keys))
        audit.record(db, "question_bank.updated", admin.id, "question_bank_record", str(r.id),
                     meta={"version": r.version, "changes": list(changes)})
        db.flush()
    return record_out(db, r.id)


def move(db: Session, admin: User, body: QBMoveIn) -> int:
    if body.folder_id is not None and db.get(QuestionBankFolder, body.folder_id) is None:
        raise _err(404, "folder_not_found", "Folder not found")
    n = 0
    for r in db.scalars(select(QuestionBankRecord).where(QuestionBankRecord.id.in_(body.record_ids))):
        if r.folder_id == body.folder_id:
            continue
        m = db.get(LearningMaterial, r.material_id) if r.material_id else None
        old = str(r.folder_id) if r.folder_id else None
        r.folder_id = body.folder_id
        _revise(db, r, "moved", admin.id, {"folder_id": [old, str(body.folder_id) if body.folder_id else None]},
                _meta(m, r) if m else _collection_meta(r), bump=False)
        n += 1
    if n:
        audit.record(db, "question_bank.moved", admin.id, "question_bank_folder",
                     str(body.folder_id) if body.folder_id else None, meta={"records": n})
    db.flush()
    return n


def history(db: Session, rid: uuid.UUID) -> QBHistory:
    r = get_record(db, rid)
    m = db.get(LearningMaterial, r.material_id) if r.material_id else None
    names = {}

    def name(uid):
        if uid is None:
            return None
        if uid not in names:
            u = db.get(User, uid)
            names[uid] = u.display_name if u else None
        return names[uid]

    entries = [HistoryEntry(kind="revision", action=v.action, version=v.version, actor_name=name(v.actor_id),
                            created_at=v.created_at, changes=v.changes or {})
               for v in db.scalars(select(QuestionBankRevision).where(QuestionBankRevision.record_id == rid))]
    entries += [HistoryEntry(kind="transfer", action=e.action, version=e.source_version, actor_name=name(e.actor_id),
                             created_at=e.created_at, destination=e.destination, from_status=e.from_status,
                             to_status=e.to_status, error=e.error)
                for e in db.scalars(select(QuestionBankTransferEvent).where(QuestionBankTransferEvent.record_id == rid))]
    entries.sort(key=lambda e: e.created_at, reverse=True)
    return QBHistory(record_id=r.id, name=(m.title if m else r.title) or "", version=r.version, entries=entries)


# ------------------------------------------------------------------ transfer

def _transfer_row(db: Session, rid: uuid.UUID, dest: str) -> QuestionBankTransfer:
    db.execute(insert(QuestionBankTransfer).values(id=uuid.uuid4(), record_id=rid, destination=dest)
               .on_conflict_do_nothing(constraint="uq_qb_transfers_record_destination"))
    return db.scalar(select(QuestionBankTransfer).where(QuestionBankTransfer.record_id == rid,
                                                        QuestionBankTransfer.destination == dest))


COLLECTION_BLOCK = ("This collection is not linked to a file, so it cannot be transferred. Its questions stay in "
                    "the Question Bank and in existing practice history.")
NO_LEVEL_MSG = "No JLPT level. Choose N5 to N1 first (levels are never guessed from file names)."
NO_GRADABLE_MSG = ("No question with a verified answer key yet, so learners would get an empty session. Check the "
                   "answer keys in the Question Bank.")


def blocking_pages(db: Session, m: LearningMaterial) -> list[dict]:
    """Halaman gagal/terlewat (belum di-acknowledge) per dokumen paket materi, dengan aturan yang sama seperti
    gate "pages" Content Studio: job QUESTIONS terbaru yang sudah selesai."""
    from app.models import Document, ExtractionJob
    from app.models.enums import ImportTarget, JobStatus
    from app.services import import_screening
    from app.services.import_service import ACTIVE as EXTRACTION_ACTIVE
    out = []
    for f in lms.package_files(db, m):
        if f.source != "document":
            continue
        j = db.scalar(select(ExtractionJob).where(ExtractionJob.document_id == f.file_id,
                                                  ExtractionJob.target == ImportTarget.QUESTIONS)
                      .order_by(ExtractionJob.created_at.desc()).limit(1))
        if j is None or j.status in EXTRACTION_ACTIVE or j.status == JobStatus.CANCELLED or not j.pages:
            continue
        doc = db.get(Document, f.file_id)
        if doc is None:
            continue
        pages = import_screening.manifest(j, doc)["blocking_pages"]
        if pages:
            out.append({"job_id": j.id, "document_id": doc.id, "title": f.title, "pages": list(pages)})
    return out


def acknowledge_record_pages(db: Session, admin: User, rid: uuid.UUID, note: str) -> list[dict]:
    """Admin menyatakan dengan sadar bahwa halaman gagal/terlewat pada semua dokumen record ini boleh dilewati
    (mis. file sumber hilang dari storage sehingga tidak bisa diproses ulang). Gate tidak dimatikan: setiap
    halaman dicatat per job (import.pages_acknowledged) + riwayat record + audit question_bank.pages_acknowledged."""
    from app.models import Document, ExtractionJob
    from app.services import import_screening
    r = get_record(db, rid)
    if r.kind != "material" or r.material_id is None:
        raise _err(422, "not_a_file", "This record has no source document, so there are no pages to acknowledge.")
    m = db.get(LearningMaterial, r.material_id)
    items = blocking_pages(db, m)
    if not items:
        raise _err(422, "nothing_to_acknowledge", "No failed or unprocessed page is blocking this record.")
    for it in items:
        import_screening.acknowledge_pages(db, admin, db.get(ExtractionJob, it["job_id"]),
                                           db.get(Document, it["document_id"]), it["pages"], note)
    summary = {it["title"]: it["pages"] for it in items}
    _revise(db, r, "pages_acknowledged", admin.id, {"pages": summary, "note": note[:300]}, _meta(m, r), bump=False)
    audit.record(db, "question_bank.pages_acknowledged", admin.id, "question_bank_record", str(r.id),
                 meta={"pages": summary, "note": note[:300]})
    db.flush()
    return items


def _check(db: Session, r: QuestionBankRecord, m: LearningMaterial | None, dest: str, view: _View,
           x: QBRecord | None = None) -> list[str]:
    """Alasan yang memblokir transfer (kosong = boleh). Learning Material memakai publish gate Content Studio.
    Media Library menerima SEMUA record yang punya soal (file maupun koleksi, dengan atau tanpa level), karena
    tujuannya menampilkan sebaran seluruh Question Bank kepada semua user."""
    from app.services import content_studio_service as cs
    if dest == "media_library":
        if m is not None and m.publish_status == "archived":
            return ["This content is archived in Content Studio. Restore it first."]
        if x is None or not x.question_count:
            return ["This record has no questions yet, so there is nothing to show."]
        return []
    if m is None:
        if r.kind != "collection":
            return [COLLECTION_BLOCK]
        # Koleksi (soal tanpa file / file sumber terhapus / sampel sistem): boleh ke Learning Material bila level
        # sudah diisi admin dan ada soal berkunci terverifikasi. Tidak lewat Content Studio karena tidak ada file.
        out = []
        if not r.jlpt_level:
            out.append(NO_LEVEL_MSG)
        if x is None or not x.gradable_count:
            out.append(NO_GRADABLE_MSG)
        return out
    o = view.out.get(m.id)
    if o is None:
        return ["The source file of this record was deleted."]
    if m.publish_status == "archived":
        return ["This content is archived in Content Studio. Restore it first."]
    if dest == "learning_material":
        d = cs.detail(db, db.get(User, m.owner_id), m.id)
        return [c.message for c in d.checklist if c.blocking and not c.ok]
    out = []
    if not o.jlpt_level:
        out.append(NO_LEVEL_MSG)
    if not sum(view.gradable.get(m.id, {}).values()):
        out.append("No question with a verified answer key yet, so there is nothing to count.")
    if view.pending.get(m.id):
        out.append(f"{view.pending[m.id]} extracted question(s) are still waiting for review.")
    return out


def preview(db: Session, ids: list[uuid.UUID], dest: str) -> TransferPreview:
    records = list(db.scalars(select(QuestionBankRecord).where(QuestionBankRecord.id.in_(ids))))
    rows = {x.id: x for x in _rows(db, records)}
    mids = [r.material_id for r in records if r.material_id]
    mats = {m.id: m for m in db.scalars(select(LearningMaterial).where(LearningMaterial.id.in_(mids)))} if mids else {}
    view = _View(db, list(mats.values()))
    items = []
    for r in records:
        x = rows.get(r.id)
        if x is None:
            continue
        warns = _check(db, r, mats.get(r.material_id), dest, view, x)
        st = x.transfers[dest].status
        if st == "transferred":
            warns_info = ["Already transferred and up to date. Nothing will change."]
        elif st == "outdated":
            warns_info = ["The source changed after the last transfer. This will re-sync it."]
        else:
            warns_info = []
        unverified = x.question_count - x.gradable_count
        if dest == "learning_material" and unverified > 0 and not warns:
            warns_info.append(f"{unverified} question(s) without a verified key will not appear in graded sessions.")
        m = mats.get(r.material_id)
        bp = blocking_pages(db, m) if dest == "learning_material" and m is not None else []
        items.append(TransferPreviewItem(
            record_id=x.id, name=x.name, jlpt_level=x.jlpt_level, learning_groups=x.learning_groups,
            question_count=x.question_count if dest == "media_library" else x.gradable_count, current_status=st,
            ok=not warns, warnings=warns + warns_info, kind=x.kind,
            needs_level=dest == "learning_material" and not x.jlpt_level, blocking_pages=bp))
    return TransferPreview(destination=dest, items=items, total_questions=sum(i.question_count for i in items if i.ok),
                           ready=sum(1 for i in items if i.ok), blocked=sum(1 for i in items if not i.ok))


def transfer(db: Session, admin: User, body: TransferIn) -> TransferOut:
    from app.services import content_studio_service as cs
    dest = body.destination
    results: list[TransferItemResult] = []
    records = {r.id: r for r in db.scalars(select(QuestionBankRecord).where(QuestionBankRecord.id.in_(body.record_ids)))}
    mids = [r.material_id for r in records.values() if r.material_id]
    mats = {m.id: m for m in db.scalars(select(LearningMaterial).where(LearningMaterial.id.in_(mids)))} if mids else {}
    refresh(db, [r for r in records.values() if r.material_id], mats)
    view = _View(db, list(mats.values()))
    qrows = {x.id: x for x in _rows(db, list(records.values()))}
    for rid in dict.fromkeys(body.record_ids):
        r = records.get(rid)
        if r is None:
            results.append(TransferItemResult(record_id=rid, name=None, status="not_transferred", outcome="not_found",
                                              message="Record not found"))
            continue
        m = mats.get(r.material_id)
        x = qrows.get(rid)
        name = x.name if x is not None else (m.title if m is not None else r.title)
        if m is None and dest != "media_library" and r.kind != "collection":
            results.append(TransferItemResult(record_id=rid, name=r.title, status="not_transferred",
                                              outcome="failed", message=COLLECTION_BLOCK))
            continue
        key = f"{body.idempotency_key}:{rid}:{dest}:{body.action}"
        prev = db.scalar(select(QuestionBankTransferEvent).where(QuestionBankTransferEvent.idempotency_key == key))
        if prev is not None:  # permintaan ulang (retry jaringan/double click): kembalikan hasil sebelumnya
            results.append(TransferItemResult(record_id=rid, name=name, status=prev.to_status, outcome="replayed",
                                              message=prev.error))
            continue
        t = _transfer_row(db, rid, dest)
        before = t.status
        with db.begin_nested():
            if body.action == "withdraw":
                if dest == "learning_material" and m is not None and m.publish_status == "published":
                    cs.set_status(db, db.get(User, m.owner_id), m.id, "unpublish")
                t.status, t.last_error = "not_transferred", None
                if dest == "media_library":
                    t.snapshot = None
                outcome, msg = "withdrawn", None
            elif before == "transferred" and t.source_version == r.version and (
                    dest != "media_library" or t.snapshot == media_snapshot(x)):
                outcome, msg = "unchanged", "Already transferred and up to date"
            else:
                problems = _check(db, r, m, dest, view, x)
                t.attempts += 1
                if problems:
                    t.status, t.last_error = "failed", " ".join(problems)
                    outcome, msg = "failed", t.last_error
                else:
                    if dest == "learning_material" and m is not None and m.publish_status != "published":
                        cs.publish(db, db.get(User, m.owner_id), m.id)
                    if dest == "media_library":
                        snap = media_snapshot(x)
                    elif m is None:  # koleksi
                        snap = collection_snapshot(x)
                    else:
                        snap = _snapshot(m, view)
                    t.status, t.source_version, t.snapshot = "transferred", r.version, snap
                    t.transferred_by, t.transferred_at, t.last_error = admin.id, datetime.now(UTC), None
                    outcome, msg = ("resynced" if before == "outdated" else "transferred"), None
            db.add(QuestionBankTransferEvent(
                transfer_id=t.id, record_id=rid, destination=dest,
                action="withdraw" if body.action == "withdraw" else ("resync" if before == "outdated" else "transfer"),
                idempotency_key=key, actor_id=admin.id, from_status=before, to_status=t.status,
                source_version=r.version, error=t.last_error if outcome == "failed" else None))
            audit.record(db, f"question_bank.{outcome}", admin.id, "question_bank_record", str(rid),
                         meta={"destination": dest, "version": r.version, "from": before, "to": t.status})
        results.append(TransferItemResult(record_id=rid, name=name, status=t.status, outcome=outcome, message=msg))
    db.flush()
    return TransferOut(destination=dest, results=results,
                       transferred=sum(1 for x in results if x.outcome in ("transferred", "resynced")),
                       failed=sum(1 for x in results if x.outcome == "failed"))


def on_material_hidden(db: Session, actor: User, m: LearningMaterial) -> None:
    """Content Studio unpublish/archive: tujuan Learning Material tidak lagi menayangkan materi ini."""
    r = record_for_material(db, m.id)
    if r is None:
        return
    t = db.scalar(select(QuestionBankTransfer).where(QuestionBankTransfer.record_id == r.id,
                                                     QuestionBankTransfer.destination == "learning_material"))
    if t is None or t.status == "not_transferred":
        return
    before = t.status
    t.status = "not_transferred"
    db.add(QuestionBankTransferEvent(transfer_id=t.id, record_id=r.id, destination="learning_material",
                                     action="withdraw", actor_id=actor.id, from_status=before,
                                     to_status="not_transferred", source_version=r.version,
                                     error="Unpublished or archived from Content Studio"))


def on_material_published(db: Session, actor: User, m: LearningMaterial) -> None:
    """Publish lama dari Content Studio (API kompatibel): Save + tandai transfer Learning Material agar Question Bank
    tetap menjadi catatan kanonik."""
    r = record_for_material(db, m.id)
    if r is None:
        save_from_studio(db, actor, m.id)
        r = record_for_material(db, m.id)
    refresh(db, [r], {m.id: m})
    view = _View(db, [m])
    t = _transfer_row(db, r.id, "learning_material")
    if t.status == "transferred" and t.source_version == r.version:
        return
    before = t.status
    t.status, t.source_version, t.snapshot = "transferred", r.version, _snapshot(m, view) if m.id in view.out else None
    t.transferred_by, t.transferred_at, t.attempts, t.last_error = actor.id, datetime.now(UTC), t.attempts + 1, None
    db.add(QuestionBankTransferEvent(transfer_id=t.id, record_id=r.id, destination="learning_material",
                                     action="transfer", actor_id=actor.id, from_status=before, to_status="transferred",
                                     source_version=r.version))


def active_projection(db: Session, dest: str) -> list[QuestionBankTransfer]:
    return list(db.scalars(select(QuestionBankTransfer).where(QuestionBankTransfer.destination == dest,
                                                              QuestionBankTransfer.status.in_(ACTIVE))))


# ------------------------------------------------------------------ Media Library: cermin otomatis Question Bank
#
# Konsep: sebaran SELURUH Question Bank (semua file dan koleksi, semua soal) terlihat oleh semua user di Media
# Library. Karena itu transfer media_library berjalan otomatis untuk setiap record yang punya soal: dibuat saat
# pertama terlihat, di-resync saat isi/metadata berubah, dan dicabut otomatis bila record kosong atau diarsipkan.
# Admin tetap bisa Withdraw dari Question Bank; record yang di-withdraw admin tidak dikirim ulang sampai admin
# mentransfernya lagi. Snapshot hanya judul + JUMLAH per kategori (tanpa teks soal, pilihan, kunci, transkrip).

AUTO_SYNC = "auto_sync"


def media_snapshot(x: QBRecord) -> dict:
    """Proyeksi Media Library dari baris Question Bank. Angka SAMA dengan kolom Questions di Question Bank."""
    counts = {c: int(n) for c, n in x.category_counts.items() if n}
    return {"title": x.name, "jlpt_level": x.jlpt_level, "category_counts": counts,
            "question_total": sum(counts.values()), "verified_total": x.gradable_count,
            "learning_groups": groups_of(counts), "file_type": x.file_type, "kind": x.kind,
            "source_note": x.source_note}


def collection_snapshot(x: QBRecord) -> dict:
    """Proyeksi Learning Material untuk koleksi: metadata + jumlah soal (tanpa isi soal)."""
    return {"title": x.name, "jlpt_level": x.jlpt_level, "category_counts": x.category_counts,
            "question_total": x.gradable_count, "learning_groups": x.learning_groups, "file_type": "collection"}


def transferred_collections(db: Session) -> list[QuestionBankRecord]:
    """Koleksi yang ditransfer ke Learning Material (status aktif) dan sudah punya level."""
    return list(db.scalars(
        select(QuestionBankRecord)
        .join(QuestionBankTransfer, (QuestionBankTransfer.record_id == QuestionBankRecord.id)
              & (QuestionBankTransfer.destination == "learning_material"))
        .where(QuestionBankRecord.kind == "collection", QuestionBankRecord.status == "saved",
               QuestionBankRecord.jlpt_level.is_not(None), QuestionBankTransfer.status.in_(ACTIVE))))


def _withdrawn_by_admin(db: Session, rids: list[uuid.UUID]) -> set[uuid.UUID]:
    """Record yang event Media Library terakhirnya adalah withdraw manual admin."""
    if not rids:
        return set()
    last: dict[uuid.UUID, str] = {}
    for rid, action in db.execute(
            select(QuestionBankTransferEvent.record_id, QuestionBankTransferEvent.action)
            .where(QuestionBankTransferEvent.destination == "media_library",
                   QuestionBankTransferEvent.record_id.in_(rids))
            .order_by(QuestionBankTransferEvent.created_at, QuestionBankTransferEvent.id)):
        last[rid] = action
    return {rid for rid, a in last.items() if a == "withdraw"}


def sync_media_library(db: Session, *, rows: list[QBRecord] | None = None, dry_run: bool = False) -> dict:
    """Samakan proyeksi Media Library dengan Question Bank. Idempotent: tanpa perubahan sumber tidak ada tulisan.
    dry_run=True hanya menghitung apa yang akan berubah."""
    if rows is None:
        records = list(db.scalars(select(QuestionBankRecord).where(QuestionBankRecord.status == "saved")))
        rows = _rows(db, records)
    report = {"records": len(rows), "transferred": 0, "resynced": 0, "withdrawn": 0, "unchanged": 0,
              "skipped_withdrawn_by_admin": 0, "skipped_empty": 0, "changed": 0, "dry_run": dry_run}
    rids = [x.id for x in rows]
    existing = {t.record_id: t for t in db.scalars(select(QuestionBankTransfer).where(
        QuestionBankTransfer.destination == "media_library", QuestionBankTransfer.record_id.in_(rids)))} if rids else {}
    withdrawn = _withdrawn_by_admin(db, [rid for rid, t in existing.items() if t.status == "not_transferred"])
    now = datetime.now(UTC)
    for x in rows:
        t = existing.get(x.id)
        # Koleksi milik sistem (soal contoh seed untuk deploy/perbaikan) tidak pernah tampil di Media Library
        eligible = x.question_count > 0 and x.publish_status != "archived" and not x.system_owned
        if not eligible:
            report["skipped_empty"] += 1
            if t is None or t.status not in ACTIVE:
                continue
            report["withdrawn"] += 1
            if dry_run:
                continue
            before = t.status
            t.status, t.snapshot, t.last_error = "not_transferred", None, None
            db.add(QuestionBankTransferEvent(transfer_id=t.id, record_id=x.id, destination="media_library",
                                             action=AUTO_SYNC, from_status=before, to_status="not_transferred",
                                             source_version=x.version, error="Record has no questions, is archived, or is a system collection"))
            continue
        if x.id in withdrawn:
            report["skipped_withdrawn_by_admin"] += 1
            continue
        snap = media_snapshot(x)
        if t is not None and t.status == "transferred" and t.source_version == x.version and t.snapshot == snap:
            report["unchanged"] += 1
            continue
        before = t.status if t is not None else "not_transferred"
        report["resynced" if before in ACTIVE else "transferred"] += 1
        if dry_run:
            continue
        t = t or _transfer_row(db, x.id, "media_library")
        t.status, t.source_version, t.snapshot, t.last_error = "transferred", x.version, snap, None
        t.transferred_at = now
        db.add(QuestionBankTransferEvent(transfer_id=t.id, record_id=x.id, destination="media_library",
                                         action=AUTO_SYNC, from_status=before, to_status="transferred",
                                         source_version=x.version))
    report["changed"] = report["transferred"] + report["resynced"] + report["withdrawn"]
    if not dry_run and report["changed"]:
        audit.record(db, "question_bank.media_library_sync", None, "question_bank", None,
                     meta={k: v for k, v in report.items() if k != "dry_run"})
        db.flush()
    return report




# ------------------------------------------------------------------ satu bank soal: setiap soal punya record
#
# Question Bank (Resources Studio) adalah SATU-SATUNYA bank soal. Tabel questions tetap menjadi penyimpanan butir
# soal (dipakai sesi latihan, mock exam, jawaban, bookmark), tetapi setiap soal dikelola lewat record Question Bank:
# - soal dari file (dokumen / audio) -> record material milik materi file itu;
# - soal tanpa file, atau file sumbernya sudah dihapus -> record koleksi (question_bank_record_questions).
# Dipanggil saat soal dibuat (Save review ekstraksi, soal manual, sinkronisasi Choukai) dan oleh skrip migrasi
# scripts.migrate_legacy_question_bank untuk data question bank lama.

LEGACY_ORIGIN = "legacy_question_bank"


def _material_for_source(db: Session, *, document_id=None, media_asset_id=None) -> tuple[LearningMaterial | None, bool]:
    """Materi Content Studio untuk file sumber. File tambahan paket -> materi induk paket. Membuat baris materi
    (draft, idempotent) bila belum ada. (None, False) bila file hilang/dihapus atau bukan media yang bisa dipelajari."""
    from app.models import Document, MediaAsset
    from app.models.learning_material import LearningMaterialAsset as LMA
    if document_id is not None:
        doc = db.get(Document, document_id)
        if doc is None or doc.deleted_at is not None:
            return None, False
        parent = db.scalar(select(LMA.material_id).where(LMA.document_id == document_id).limit(1))
        if parent is not None:
            return db.get(LearningMaterial, parent), False
        m = db.scalar(select(LearningMaterial).where(LearningMaterial.document_id == document_id))
        if m is not None:
            return m, False
        lms.register_document(db, doc)
        db.flush()
        return db.scalar(select(LearningMaterial).where(LearningMaterial.document_id == document_id)), True
    asset = db.get(MediaAsset, media_asset_id)
    if asset is None:
        return None, False
    parent = db.scalar(select(LMA.material_id).where(LMA.media_asset_id == media_asset_id).limit(1))
    if parent is not None:
        return db.get(LearningMaterial, parent), False
    m = db.scalar(select(LearningMaterial).where(LearningMaterial.media_asset_id == media_asset_id))
    if m is not None:
        return m, False
    lms.register_media(db, asset)
    db.flush()
    m = db.scalar(select(LearningMaterial).where(LearningMaterial.media_asset_id == media_asset_id))
    return m, m is not None


def ensure_material_record(db: Session, actor_id: uuid.UUID | None, m: LearningMaterial, origin: str,
                           *, material_created: bool = False) -> tuple[QuestionBankRecord, bool]:
    """Record material untuk materi m (idempotent, UNIQUE material_id). Tidak menerbitkan apa pun."""
    existing = record_for_material(db, m.id)
    if existing is not None:
        return existing, False
    prov = _provenance(db, m, origin)
    if material_created:
        prov["material_created"] = True
    rid = db.execute(insert(QuestionBankRecord).values(
        id=uuid.uuid4(), kind="material", material_id=m.id, version=1, saved_by=actor_id, updated_by=actor_id,
        provenance=prov).on_conflict_do_nothing().returning(QuestionBankRecord.id)).scalar()
    if rid is None:
        return record_for_material(db, m.id), False
    r = db.get(QuestionBankRecord, rid)
    r.content_fingerprint = _fingerprints(db, [m])[m.id]
    db.add(QuestionBankRevision(record_id=r.id, version=1, action="saved" if origin != LEGACY_ORIGIN else "migrated",
                                actor_id=actor_id, changes={"origin": origin}, snapshot=_meta(m, r)))
    audit.record(db, "question_bank.saved", actor_id, "question_bank_record", str(r.id),
                 meta={"material_id": str(m.id), "origin": origin})
    db.flush()
    return r, True


def _collection_spec(db: Session, q: Question) -> tuple[str, str, uuid.UUID | None]:
    """(collection_key, judul, owner_id) wadah koleksi untuk soal tanpa materi."""
    from app.models import Document
    from app.models.enums import SourceType
    if q.source_document_id is not None:
        doc = db.get(Document, q.source_document_id)
        name = doc.original_filename if doc else "unknown file"
        return f"document:{q.source_document_id}", f"{name} (source file deleted)"[:160], q.owner_id
    if q.audio_asset_id is not None:
        return f"media:{q.audio_asset_id}", "Questions with audio (no learning material)", q.owner_id
    if q.source_type == SourceType.SEED or q.owner_id is None:
        return "system:sample", "System sample questions", None
    owner = db.get(User, q.owner_id)
    who = (owner.display_name if owner else None) or "unknown"
    return f"manual:{q.owner_id}", f"Manual questions · {who}"[:160], q.owner_id


def ensure_collection(db: Session, actor_id: uuid.UUID | None, key: str, title: str, owner_id: uuid.UUID | None,
                      origin: str) -> tuple[QuestionBankRecord, bool]:
    rid = db.execute(insert(QuestionBankRecord).values(
        id=uuid.uuid4(), kind="collection", collection_key=key, title=title, owner_id=owner_id, version=1,
        saved_by=actor_id, updated_by=actor_id, provenance={"saved_from": origin, "collection_key": key})
        .on_conflict_do_nothing(index_elements=["collection_key"]).returning(QuestionBankRecord.id)).scalar()
    if rid is None:
        return db.scalar(select(QuestionBankRecord).where(QuestionBankRecord.collection_key == key)), False
    r = db.get(QuestionBankRecord, rid)
    db.add(QuestionBankRevision(record_id=r.id, version=1, action="saved" if origin != LEGACY_ORIGIN else "migrated",
                                actor_id=actor_id, changes={"origin": origin}, snapshot={"name": title}))
    audit.record(db, "question_bank.collection_created", actor_id, "question_bank_record", str(r.id),
                 meta={"collection_key": key, "origin": origin})
    db.flush()
    return r, True


def attach_question(db: Session, actor_id: uuid.UUID | None, q: Question, origin: str = "manual") -> dict:
    """Pastikan soal q dikelola sebuah record Question Bank. Idempotent. Mengembalikan apa yang dibuat."""
    from app.models.question_bank import QuestionBankRecordQuestion as QBRQ
    out = {"record_id": None, "record_created": False, "material_created": False, "linked": False}
    linked = db.scalar(select(QBRQ.record_id).where(QBRQ.question_id == q.id))
    if linked is not None:
        out["record_id"] = linked
        return out
    m, made = (None, False)
    if q.source_document_id is not None:
        m, made = _material_for_source(db, document_id=q.source_document_id)
    elif q.audio_asset_id is not None:
        m, made = _material_for_source(db, media_asset_id=q.audio_asset_id)
    if m is not None:
        r, created = ensure_material_record(db, actor_id, m, origin, material_created=made)
        out.update(record_id=r.id, record_created=created, material_created=made)
        return out
    key, title, owner_id = _collection_spec(db, q)
    r, created = ensure_collection(db, actor_id, key, title, owner_id, origin)
    res = db.execute(insert(QBRQ).values(question_id=q.id, record_id=r.id,
                                         origin="legacy_migration" if origin == LEGACY_ORIGIN else origin)
                     .on_conflict_do_nothing(index_elements=["question_id"]))
    if res.rowcount:
        r.updated_at = datetime.now(UTC)
    out.update(record_id=r.id, record_created=created, linked=bool(res.rowcount))
    db.flush()
    return out


def unlinked_question_ids(db: Session, *, include_deleted: bool = False) -> list[uuid.UUID]:
    """Soal yang belum dikelola record Question Bank mana pun (sisa question bank lama)."""
    from app.models.learning_material import LearningMaterialAsset as LMA
    from app.models.question_bank import QuestionBankRecordQuestion as QBRQ
    rec_mat = select(QuestionBankRecord.material_id).where(QuestionBankRecord.material_id.is_not(None))
    doc_ok = or_(
        Question.source_document_id.in_(select(LearningMaterial.document_id).where(LearningMaterial.id.in_(rec_mat))),
        Question.source_document_id.in_(select(LMA.document_id).where(LMA.material_id.in_(rec_mat),
                                                                       LMA.document_id.is_not(None))))
    med_ok = or_(
        Question.audio_asset_id.in_(select(LearningMaterial.media_asset_id).where(LearningMaterial.id.in_(rec_mat))),
        Question.audio_asset_id.in_(select(LMA.media_asset_id).where(LMA.material_id.in_(rec_mat),
                                                                      LMA.media_asset_id.is_not(None))))
    from app.models import Document
    live_doc = select(Document.id).where(Document.deleted_at.is_(None))
    stmt = select(Question.id).where(
        ~select(QBRQ.question_id).where(QBRQ.question_id == Question.id).exists(),
        ~and_(Question.source_document_id.is_not(None), Question.source_document_id.in_(live_doc), doc_ok),
        ~and_(Question.source_document_id.is_(None), Question.audio_asset_id.is_not(None), med_ok))
    if not include_deleted:
        stmt = stmt.where(Question.deleted_at.is_(None))
    return list(db.scalars(stmt.order_by(Question.created_at)))


def migrate_legacy(db: Session, *, actor_id: uuid.UUID | None = None) -> dict:
    """Pindahkan semua soal question bank lama ke Question Bank: setiap soal (termasuk soft-deleted) mendapat
    record. Tidak mengubah/menghapus soal, jawaban, sesi, bookmark. Idempotent: jalankan ulang = 0 perubahan.
    Pemanggil yang menentukan commit (dry-run = rollback)."""
    from app.models import Document
    before = unlinked_question_ids(db, include_deleted=True)
    report = {
        "questions_total": db.scalar(select(func.count()).select_from(Question)),
        "questions_live": db.scalar(select(func.count()).select_from(Question).where(Question.deleted_at.is_(None))),
        "unlinked_before": len(before),
        "unlinked_before_live": len(unlinked_question_ids(db)),
        "materials_created": 0, "material_records_created": 0, "collections_created": 0, "questions_linked": 0,
        "by_record": {}, "created": {"materials": [], "records": [], "linked_questions": []},
    }
    for qid in before:
        q = db.get(Question, qid)
        res = attach_question(db, actor_id, q, LEGACY_ORIGIN)
        r = db.get(QuestionBankRecord, res["record_id"])
        if res["material_created"]:
            report["materials_created"] += 1
            report["created"]["materials"].append(str(r.material_id))
        if res["record_created"]:
            report["created"]["records"].append(str(r.id))
            report["collections_created" if r.kind == "collection" else "material_records_created"] += 1
        if res["linked"]:
            report["questions_linked"] += 1
            report["created"]["linked_questions"].append(str(q.id))
        if r.kind == "collection":
            label = r.title
        else:
            m = db.get(LearningMaterial, r.material_id)
            doc = db.get(Document, m.document_id) if m.document_id else None
            label = m.title or (doc.original_filename if doc else f"material {m.id}")
        b = report["by_record"].setdefault(str(r.id), {"kind": r.kind, "name": label, "questions": 0})
        b["questions"] += 1
    db.flush()
    report["unlinked_after"] = len(unlinked_question_ids(db, include_deleted=True))
    if report["created"]["records"] or report["questions_linked"]:
        audit.record(db, "question_bank.legacy_migrated", actor_id, "question_bank", None,
                     meta={k: report[k] for k in ("unlinked_before", "unlinked_after", "materials_created",
                                                  "material_records_created", "collections_created",
                                                  "questions_linked")})
    return report


def rollback_legacy(db: Session) -> dict:
    """Kembalikan hasil migrate_legacy: hapus tautan koleksi hasil migrasi, record yang dibuat migrasi (beserta
    revisi/transfer-nya) bila belum pernah ditransfer, dan baris materi draft yang dibuat migrasi. Soal tidak
    disentuh."""
    from app.models.question_bank import QuestionBankRecordQuestion as QBRQ
    from sqlalchemy import delete
    out = {"links_removed": 0, "records_removed": 0, "materials_removed": 0, "records_kept_transferred": 0}
    out["links_removed"] = db.execute(delete(QBRQ).where(QBRQ.origin == "legacy_migration")).rowcount
    recs = list(db.scalars(select(QuestionBankRecord).where(
        QuestionBankRecord.provenance["saved_from"].astext == LEGACY_ORIGIN)))
    for r in recs:
        moved = db.scalar(select(func.count()).select_from(QuestionBankTransfer).where(
            QuestionBankTransfer.record_id == r.id, QuestionBankTransfer.status != "not_transferred",
            # Media Library hanya cermin analitik otomatis, tidak menahan rollback
            QuestionBankTransfer.destination == "learning_material"))
        has_members = r.kind == "collection" and db.scalar(
            select(func.count()).select_from(QBRQ).where(QBRQ.record_id == r.id))
        if moved or has_members:
            out["records_kept_transferred"] += 1
            continue
        mid = r.material_id if (r.provenance or {}).get("material_created") else None
        db.delete(r)
        db.flush()
        out["records_removed"] += 1
        if mid is not None:
            m = db.get(LearningMaterial, mid)
            if m is not None and m.publish_status == "draft":
                db.delete(m)
                out["materials_removed"] += 1
    db.flush()
    audit.record(db, "question_bank.legacy_rolled_back", None, "question_bank", None, meta=out)
    return out


def _record_question_filter(db: Session, r: QuestionBankRecord):
    """Kondisi SQL soal-soal milik record (material: file sumber + file paket; koleksi: tautan eksplisit)."""
    from app.models.question_bank import QuestionBankRecordQuestion as QBRQ
    if r.kind == "collection":
        return Question.id.in_(select(QBRQ.question_id).where(QBRQ.record_id == r.id))
    m = db.get(LearningMaterial, r.material_id)
    ds, ms = _source_ids(db, [m])[m.id]
    conds = []
    if ds:
        conds.append(Question.source_document_id.in_(ds))
    if ms:
        conds.append(and_(Question.source_document_id.is_(None), Question.audio_asset_id.in_(ms)))
    return or_(*conds) if conds else sa_false()


def record_questions(db: Session, rid: uuid.UUID, *, q: str | None = None, category: str | None = None,
                     include_deleted: bool = False, page: int = 1, page_size: int = 50) -> QBQuestionList:
    from app.models import QuestionOption
    r = get_record(db, rid)
    base = select(Question).where(_record_question_filter(db, r))
    if not include_deleted:
        base = base.where(Question.deleted_at.is_(None))
    counts = {(c.value if hasattr(c, "value") else str(c)): n for c, n in db.execute(
        select(Question.category, func.count()).where(_record_question_filter(db, r), Question.deleted_at.is_(None))
        .group_by(Question.category))}
    if category:
        base = base.where(Question.category == category)
    needle = (q or "").strip()
    if needle:
        like = f"%{needle}%"
        base = base.where(or_(Question.stem_ja.ilike(like), Question.prompt_ja.ilike(like), Question.code.ilike(like),
                              Question.source_question_number == needle))
    total = db.scalar(select(func.count()).select_from(base.subquery()))
    rows = list(db.scalars(base.order_by(Question.source_page.asc().nulls_last(), Question.created_at)
                           .offset((page - 1) * page_size).limit(page_size)))
    keyed = set(db.scalars(select(QuestionOption.question_id).where(
        QuestionOption.question_id.in_([x.id for x in rows]), QuestionOption.is_correct.is_(True)))) if rows else set()
    names = _owner_names(db, {x.owner_id for x in rows})
    items = []
    for x in rows:
        text = " ".join((x.stem_ja or "").split())
        items.append(QBQuestionItem(
            id=x.id, code=x.code, category=x.category.value if hasattr(x.category, "value") else str(x.category),
            question_type=x.question_type, preview=text[:140], verification_status=str(
                x.verification_status.value if hasattr(x.verification_status, "value") else x.verification_status),
            answer_origin=str(x.answer_origin.value if hasattr(x.answer_origin, "value") else x.answer_origin),
            has_key=x.id in keyed, source_page=x.source_page, source_question_number=x.source_question_number,
            owner_name=names.get(x.owner_id) if x.owner_id else None, system_owned=x.owner_id is None,
            deleted=x.deleted_at is not None, updated_at=x.updated_at))
    return QBQuestionList(record_id=r.id, items=items, total=total, page=page, page_size=page_size,
                          category_counts=counts)


def record_of_question(db: Session, qid: uuid.UUID) -> QuestionBankRecord | None:
    """Record yang mengelola soal qid (tanpa membuat apa pun)."""
    from app.models.learning_material import LearningMaterialAsset as LMA
    from app.models.question_bank import QuestionBankRecordQuestion as QBRQ
    rid = db.scalar(select(QBRQ.record_id).where(QBRQ.question_id == qid))
    if rid is not None:
        return db.get(QuestionBankRecord, rid)
    q = db.get(Question, qid)
    if q is None:
        return None
    if q.source_document_id is not None:
        mid = db.scalar(select(LearningMaterial.id).where(LearningMaterial.document_id == q.source_document_id)) or \
            db.scalar(select(LMA.material_id).where(LMA.document_id == q.source_document_id).limit(1))
    elif q.audio_asset_id is not None:
        mid = db.scalar(select(LearningMaterial.id).where(LearningMaterial.media_asset_id == q.audio_asset_id)) or \
            db.scalar(select(LMA.material_id).where(LMA.media_asset_id == q.audio_asset_id).limit(1))
    else:
        mid = None
    return record_for_material(db, mid) if mid else None
