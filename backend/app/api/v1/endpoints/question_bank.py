"""Question Bank (Resources Studio): ADMIN ONLY. Setiap endpoint memakai AdminUser (403 untuk non-admin).

Sumber kanonik hasil Save Content Studio: folder/subfolder, edit metadata + revisi, dan dua transfer independen
(Learning Material, Media Library) yang idempotent dan tercatat di audit log.
"""
import uuid
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Response, status

from app.api.deps import AdminUser, DbSession
from app.schemas.question_bank import (
    AcknowledgeRecordPagesIn,
    DeletePreview,
    DeleteRecordIn,
    DeleteRecordOut,
    QBFolder,
    QBFolderIn,
    QBFolderPatch,
    QBHistory,
    QBList,
    QBMoveIn,
    QBQuestionList,
    QBRecord,
    QBRecordPatch,
    TransferIn,
    TransferOut,
    TransferPreview,
)
from app.services import question_bank_delete as qbdel
from app.services import question_bank_service as svc

router = APIRouter(prefix="/question-bank", tags=["question-bank"])

GroupQ = Literal["language_knowledge", "grammar", "reading", "listening"]


@router.get("/records", response_model=QBList)
def list_records(admin: AdminUser, db: DbSession,
                 level: str | None = Query(default=None, pattern=r"^([1-5]|unassigned)$"),
                 group: GroupQ | None = None, folder_id: uuid.UUID | None = None,
                 folder: Literal["none"] | None = None,
                 review: Literal["approved", "in_review", "empty"] | None = None,
                 transfer: str | None = Query(default=None, pattern=r"^(learning_material|media_library):"
                                                                    r"(not_transferred|queued|transferred|failed|outdated)$"),
                 q: str | None = Query(default=None, max_length=120),
                 sort: Literal["updated", "name", "level", "questions"] = "updated",
                 page: int = Query(default=1, ge=1, le=10_000), page_size: int = Query(default=20, ge=5, le=100),
                 document_id: uuid.UUID | None = None):
    out = svc.list_records(db, level=level, group=group, folder_id=folder_id, folder_mode=folder, review=review,
                           transfer=transfer, q=q, sort=sort, page=page, page_size=page_size, document_id=document_id)
    db.commit()  # backfill + deteksi perubahan sumber (idempotent)
    return out


@router.get("/records/{record_id}", response_model=QBRecord)
def get_record(record_id: uuid.UUID, admin: AdminUser, db: DbSession):
    out = svc.record_out(db, record_id)
    db.commit()
    return out


@router.patch("/records/{record_id}", response_model=QBRecord)
def update_record(record_id: uuid.UUID, body: QBRecordPatch, admin: AdminUser, db: DbSession):
    out = svc.update_record(db, admin, record_id, body)
    db.commit()
    return out


@router.get("/records/{record_id}/delete-preview", response_model=DeletePreview)
def delete_preview(record_id: uuid.UUID, admin: AdminUser, db: DbSession):
    return qbdel.preview(db, record_id)


@router.delete("/records/{record_id}", response_model=DeleteRecordOut)
def delete_record(record_id: uuid.UUID, body: DeleteRecordIn, admin: AdminUser, db: DbSession):
    """Hapus record + file sumbernya. Object storage baru dihapus SETELAH commit DB berhasil."""
    if not body.confirm:
        raise HTTPException(422, detail={"code": "confirm_required", "message": "Confirm the deletion first."})
    pv, purge = qbdel.delete(db, admin, record_id, withdraw=body.withdraw)
    db.commit()
    res = qbdel.purge_files(db, admin, record_id, purge)
    db.commit()
    return DeleteRecordOut(record_id=record_id, name=pv.name, questions_hidden=pv.question_count,
                           files_deleted=res["deleted"], files_failed=res["failed"],
                           files_kept=[f.name for f in pv.files if f.shared])


@router.get("/records/{record_id}/history", response_model=QBHistory)
def history(record_id: uuid.UUID, admin: AdminUser, db: DbSession):
    return svc.history(db, record_id)


@router.post("/records/move")
def move(body: QBMoveIn, admin: AdminUser, db: DbSession):
    n = svc.move(db, admin, body)
    db.commit()
    return {"moved": n}


@router.post("/records/{record_id}/acknowledge-pages", response_model=TransferPreview)
def acknowledge_pages(record_id: uuid.UUID, body: AcknowledgeRecordPagesIn, admin: AdminUser, db: DbSession):
    """Acknowledge halaman gagal/terlewat dari dialog transfer (alasan wajib, tercatat di audit log). Mengembalikan
    pratinjau transfer Learning Material terbaru untuk record ini."""
    if not body.confirm:
        raise HTTPException(422, detail={"code": "confirm_required",
                                         "message": "Confirm that you checked these pages before acknowledging."})
    svc.acknowledge_record_pages(db, admin, record_id, body.note)
    db.commit()
    return svc.preview(db, [record_id], "learning_material")


@router.post("/transfers/preview", response_model=TransferPreview)
def preview(body: TransferIn, admin: AdminUser, db: DbSession):
    out = svc.preview(db, body.record_ids, body.destination)
    db.rollback()  # pratinjau tidak pernah mengubah data
    return out


@router.post("/transfers", response_model=TransferOut)
def transfer(body: TransferIn, admin: AdminUser, db: DbSession):
    out = svc.transfer(db, admin, body)
    db.commit()
    return out


@router.get("/folders", response_model=list[QBFolder])
def folders(admin: AdminUser, db: DbSession):
    return svc.list_records(db, page_size=5).folders


@router.post("/folders", response_model=QBFolder, status_code=status.HTTP_201_CREATED)
def create_folder(body: QBFolderIn, admin: AdminUser, db: DbSession):
    f = svc.create_folder(db, admin, body)
    db.commit()
    return next(x for x in svc.list_records(db, page_size=5).folders if x.id == f.id)


@router.patch("/folders/{folder_id}", response_model=QBFolder)
def update_folder(folder_id: uuid.UUID, body: QBFolderPatch, admin: AdminUser, db: DbSession):
    f = svc.update_folder(db, admin, folder_id, body)
    db.commit()
    return next(x for x in svc.list_records(db, page_size=5).folders if x.id == f.id)


@router.delete("/folders/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_folder(folder_id: uuid.UUID, admin: AdminUser, db: DbSession):
    svc.delete_folder(db, admin, folder_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/records/{record_id}/questions", response_model=QBQuestionList)
def record_questions(record_id: uuid.UUID, admin: AdminUser, db: DbSession,
                     q: str | None = Query(default=None, max_length=100),
                     category: Literal["kanji", "vocabulary", "grammar", "reading", "listening"] | None = None,
                     include_deleted: bool = False,
                     page: int = Query(default=1, ge=1, le=10_000), page_size: int = Query(default=50, ge=5, le=100)):
    return svc.record_questions(db, record_id, q=q, category=category, include_deleted=include_deleted,
                                page=page, page_size=page_size)


@router.get("/questions/{question_id}/record")
def question_record(question_id: uuid.UUID, admin: AdminUser, db: DbSession):
    """Record Question Bank yang mengelola sebuah soal (untuk tautan balik dari halaman soal)."""
    r = svc.record_of_question(db, question_id)
    return {"record_id": r.id if r else None, "kind": r.kind if r else None}
