"""Akses file berdasarkan status terbit materi (Content Studio).

Satu tempat untuk menjawab: "apakah file ini dipakai materi PUBLISHED?" Dipakai untuk:
- otorisasi baca file milik orang lain (signed URL media, berkas PDF) hanya bila file itu bagian materi published;
- pemeriksaan dependensi sebelum file dihapus (file yang dipakai materi published tidak boleh dihapus).
"""
import uuid
from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.learning_material import LearningMaterial as LM
from app.models.learning_material import LearningMaterialAsset as LMA

PUBLISHED = "published"


@dataclass
class Usage:
    material_id: uuid.UUID
    title: str | None
    publish_status: str
    role: str  # "primary" untuk sumber utama, selain itu peran file di paket


def usage(db: Session, *, document_ids: list[uuid.UUID] | None = None,
          media_ids: list[uuid.UUID] | None = None) -> dict[uuid.UUID, list[Usage]]:
    """Materi yang memakai tiap file (sebagai sumber utama atau file paket). Key = id dokumen / media."""
    out: dict[uuid.UUID, list[Usage]] = {}
    for col, pcol, ids in ((LM.document_id, LMA.document_id, document_ids), (LM.media_asset_id, LMA.media_asset_id, media_ids)):
        if not ids:
            continue
        for fid, mid, title, st in db.execute(select(col, LM.id, LM.title, LM.publish_status).where(col.in_(ids))):
            out.setdefault(fid, []).append(Usage(mid, title, st, "primary"))
        for fid, mid, title, st, role in db.execute(
                select(pcol, LM.id, LM.title, LM.publish_status, LMA.role)
                .join(LM, LM.id == LMA.material_id).where(pcol.in_(ids))):
            out.setdefault(fid, []).append(Usage(mid, title, st, role))
    return out


def is_published(db: Session, *, document_id: uuid.UUID | None = None, media_id: uuid.UUID | None = None) -> bool:
    if document_id is not None:
        found = db.scalar(select(LM.id).where(LM.document_id == document_id, LM.publish_status == PUBLISHED).limit(1)) or \
            db.scalar(select(LMA.id).join(LM, LM.id == LMA.material_id)
                      .where(LMA.document_id == document_id, LM.publish_status == PUBLISHED).limit(1))
        return found is not None
    if media_id is not None:
        found = db.scalar(select(LM.id).where(LM.media_asset_id == media_id, LM.publish_status == PUBLISHED).limit(1)) or \
            db.scalar(select(LMA.id).join(LM, LM.id == LMA.material_id)
                      .where(LMA.media_asset_id == media_id, LM.publish_status == PUBLISHED).limit(1))
        return found is not None
    return False


def guard_delete(db: Session, *, document_id: uuid.UUID | None = None, media_id: uuid.UUID | None = None) -> None:
    """Tolak hapus file yang masih dipakai materi published. Unpublish atau lepas dari paket dulu."""
    if is_published(db, document_id=document_id, media_id=media_id):
        raise HTTPException(409, detail={
            "code": "file_in_use",
            "message": "This file is used by a published material. Unpublish it in Content Studio first."})
