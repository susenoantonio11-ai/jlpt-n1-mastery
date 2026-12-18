import uuid
from typing import Literal

from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile, status
from fastapi.responses import FileResponse

from app.api.deps import AdminUser, CurrentUser, DbSession
from app.models.enums import MediaKind
from app.schemas.media import (
    AssetBlobIn, AssetLocation, AssetOut, AssetPatch, BrowseOut, CatalogItem, FolderIn, FolderOption, FolderOut, FolderPatch,
    LibraryOut,
)
from app.schemas.question_bank import MediaAnalytics
from app.services import learning_catalog_service as catalog_svc
from app.services import media_service as svc
from app.services.storage import StorageError, get_storage

router = APIRouter(prefix="/media", tags=["media"])


@router.get("/browse", response_model=BrowseOut)
def browse(user: CurrentUser, db: DbSession, folder_id: uuid.UUID | None = None, kind: MediaKind | None = None):
    return svc.browse(db, user, folder_id, kind)


@router.get("/published", response_model=list[CatalogItem])
def published(user: CurrentUser, db: DbSession, q: str | None = Query(default=None, max_length=80),
              file_type: str | None = Query(default=None, pattern=r"^(pdf|document|image|audio|video)$")):
    """Katalog file dari materi yang sudah diterbitkan admin. Baca-saja; file dibuka lewat endpoint berizin."""
    return svc.published_catalog(db, user, q, file_type)


@router.get("/analytics", response_model=MediaAnalytics)
def analytics(user: CurrentUser, db: DbSession, level: int | None = Query(default=None, ge=1, le=5),
              group: Literal["language_knowledge", "grammar", "reading", "listening"] | None = None):
    """Media Library: dashboard analitik BACA-SAJA dari resources yang ditransfer dari Question Bank.
    Hanya agregat jumlah dan judul. Tidak ada teks soal, pilihan, kunci, pembahasan, transkrip, atau file."""
    out = catalog_svc.media_analytics(db, level=level, group=group)
    db.commit()
    return out


@router.get("/library", response_model=LibraryOut)
def library(user: CurrentUser, db: DbSession, level: int | None = Query(default=None, ge=1, le=5),
            q: str | None = Query(default=None, max_length=80),
            category: str | None = Query(default=None, pattern=r"^(kanji|vocabulary|grammar|reading|listening)$")):
    """Media Library (semua user): kartu materi published per JLPT N5-N1 dengan jumlah soal per kategori.
    Ringkasan saja: tidak ada teks soal, pilihan, kunci, atau transkrip di respons ini."""
    return svc.jlpt_library(db, user, level, q, category)


@router.get("/folders", response_model=list[FolderOption])
def all_folders(user: CurrentUser, db: DbSession):
    return svc.all_folders(db, user)


@router.post("/folders", response_model=FolderOut, status_code=status.HTTP_201_CREATED)
def create_folder(body: FolderIn, user: CurrentUser, db: DbSession):
    f = svc.create_folder(db, user, body)
    db.commit()
    return svc._folder_out(db, [f])[0]


@router.patch("/folders/{folder_id}", response_model=FolderOut)
def patch_folder(folder_id: uuid.UUID, body: FolderPatch, user: CurrentUser, db: DbSession):
    f = svc.patch_folder(db, user, folder_id, body)
    db.commit()
    return svc._folder_out(db, [f])[0]


@router.delete("/folders/{folder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_folder(folder_id: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete_folder(db, user, folder_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/assets", response_model=list[AssetOut])
def list_assets(user: CurrentUser, db: DbSession, kind: MediaKind | None = None,
                q: str | None = Query(default=None, max_length=80), limit: int = Query(default=50, ge=1, le=200)):
    return svc.search_assets(db, user, kind, q, limit)


def _choukai_auto(db, user, asset) -> None:
    """Audio choukai utuh langsung diproses otomatis: transkripsi -> deteksi soal -> Question Bank."""
    from app.services import choukai_service
    choukai_service.auto_enroll(db, user, asset)


@router.post("/assets/blob", response_model=AssetOut, status_code=status.HTTP_201_CREATED)
def register_blob(body: AssetBlobIn, user: AdminUser, db: DbSession):
    a = svc.register_blob(db, user, body)
    _choukai_auto(db, user, a)
    db.commit()
    return svc.asset_out(db, a)


@router.post("/assets/upload", response_model=AssetOut, status_code=status.HTTP_201_CREATED)
async def upload(user: AdminUser, db: DbSession, file: UploadFile = File(...), title: str | None = Form(default=None),
                 folder_id: uuid.UUID | None = Form(default=None), duration_seconds: float | None = Form(default=None)):
    """Upload multipart lewat backend: HANYA untuk storage lokal (development). Di produksi (s3) browser
    mengupload langsung ke bucket lewat /uploads/presign, lalu mendaftarkan ke /media/assets/blob."""
    from app.core.config import get_settings
    if get_settings().resolved_storage_backend != "local":
        # Tolak sebelum membaca body agar file besar tidak sempat dimuat ke RAM backend
        raise HTTPException(400, detail={"code": "use_blob_upload",
                                         "message": "Di server ini file media diupload langsung ke object storage"})
    limit = max(svc.MEDIA_MAX_MB, svc.VIDEO_MAX_MB) * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, detail={"code": "file_too_large", "message": f"Ukuran file maksimal {svc.MEDIA_MAX_MB} MB"})
    a = svc.upload_local(db, user, (file.filename or "media")[:255], data, title, folder_id, duration_seconds)
    _choukai_auto(db, user, a)
    db.commit()
    return svc.asset_out(db, a)


@router.get("/assets/{asset_id}", response_model=AssetOut)
def get_asset(asset_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.asset_out(db, svc.own_asset(db, user, asset_id))


@router.patch("/assets/{asset_id}", response_model=AssetOut)
def patch_asset(asset_id: uuid.UUID, body: AssetPatch, user: AdminUser, db: DbSession):
    a = svc.patch_asset(db, user, asset_id, body)
    _choukai_auto(db, user, a)
    db.commit()
    return svc.asset_out(db, a)


@router.delete("/assets/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_asset(asset_id: uuid.UUID, user: AdminUser, db: DbSession):
    svc.delete_asset(db, user, asset_id)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/assets/{asset_id}/transcribe", response_model=AssetOut)
def transcribe(asset_id: uuid.UUID, user: AdminUser, db: DbSession, overwrite: bool = False):
    """Transkripsi audio dengan AI (segmen bertimestamp + kosakata). Memakai kuota provider AI."""
    from app.services import ai_service
    a = ai_service.transcribe(db, user, asset_id, overwrite)
    db.commit()
    return svc.asset_out(db, a)


@router.get("/assets/{asset_id}/locate", response_model=AssetLocation)
def locate(asset_id: uuid.UUID, user: CurrentUser, db: DbSession):
    """Dipakai route Next.js /api/media?id= untuk mengalihkan ke URL bertanda tangan berumur pendek."""
    return svc.locate(db, user, asset_id)


@router.get("/assets/{asset_id}/file")
def file(asset_id: uuid.UUID, user: CurrentUser, db: DbSession):
    """Stream file dari storage lokal (mendukung Range untuk seek audio)."""
    loc = svc.locate(db, user, asset_id)
    if loc.storage_backend != "local":
        raise HTTPException(400, detail={"code": "use_media_route", "message": "File ini disajikan lewat /api/media"})
    try:
        path = get_storage("local").path_of(loc.storage_key)
    except StorageError as e:
        raise HTTPException(410, detail={"code": "file_missing", "message": "File tidak ditemukan di storage"}) from e
    return FileResponse(path, media_type=loc.mime_type, headers={"Cache-Control": "private, max-age=3600"})
