"""Koleksi kanji/kosakata dari seleksi teks (toolbar mengambang di seluruh aplikasi)."""
import uuid
from typing import Literal

from fastapi import APIRouter, Query, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.collection import (
    EnrichIn, EnrichOut, IdentifyIn, IdentifyOut, PreviewIn, PreviewOut, QuickSaveIn, QuickSaveOut, RecentList, SaveIn,
    SaveOut,
)
from app.services import collection_service as svc

router = APIRouter(prefix="/collect", tags=["collect"])


@router.post("/identify", response_model=IdentifyOut)
def identify(body: IdentifyIn, user: CurrentUser):
    """Tentukan apakah seleksi itu kanji tunggal, kata, kata berubah bentuk, atau frasa. Tanpa AI."""
    return svc.identify(body.text, body.context)


@router.post("/preview", response_model=PreviewOut)
def preview(body: PreviewIn, user: CurrentUser, db: DbSession):
    """Data kamus terbuka + cek duplikat untuk modal preview. Tanpa AI."""
    return svc.preview(db, user, body)


@router.post("/enrich", response_model=EnrichOut)
def enrich(body: EnrichIn, user: CurrentUser, db: DbSession):
    """Arti Indonesia, arti di konteks, contoh kalimat, kolokasi, sinonim. Dibuat AI, perlu dicek. Memakai kuota AI."""
    out = svc.enrich(db, user, body)
    db.commit()
    return out


@router.post("", response_model=SaveOut, status_code=status.HTTP_200_OK)
def save(body: SaveIn, user: CurrentUser, db: DbSession):
    """Simpan ke Kosakata/Kanji Library. action=create menolak duplikat (409) supaya user memilih tindakan."""
    out = svc.save(db, user, body)
    db.commit()
    return out


@router.post("/quick", response_model=QuickSaveOut)
def quick_save(body: QuickSaveIn, user: CurrentUser, db: DbSession):
    """Simpan cepat ke Favorit (tanpa AI). status=exists + 言葉あり bila sudah ada, saved + 保存済み bila baru."""
    out = svc.quick_save(db, user, body)
    db.commit()
    return out


@router.get("/recent", response_model=RecentList)
def recent(user: CurrentUser, db: DbSession, kind: Literal["vocabulary", "kanji"] | None = None,
           limit: int = Query(default=12, ge=1, le=50)):
    return svc.recent(db, user, kind, limit)


@router.delete("/contexts/{context_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_context(context_id: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete_context(db, user, context_id)
    db.commit()
