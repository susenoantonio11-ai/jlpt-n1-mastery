"""Learning Materials (Learning Center) dan Learning Workspace."""
import uuid
from typing import Literal

from fastapi import APIRouter, Query

from app.api.deps import CurrentUser, DbSession
from app.schemas.learning_materials import (
    MaterialDetail, MaterialListOut, MaterialOut, MaterialPatch, MaterialSessionIn, MaterialSessionOut,
)
from app.schemas.question_bank import CatalogCountOut, CatalogSessionIn, CatalogSessionOut, LearningCatalog
from app.services import learning_catalog_service as catalog_svc
from app.services import learning_material_service as svc

router = APIRouter(prefix="/learning-materials", tags=["learning-materials"])


@router.get("", response_model=MaterialListOut)
def list_materials(user: CurrentUser, db: DbSession,
                   level: str | None = Query(default=None, pattern=r"^([1-5]|unassigned)$"),
                   category: str | None = Query(default=None, max_length=32),
                   q: str | None = Query(default=None, max_length=120),
                   status: Literal["ready", "processing", "needs_review", "not_processed", "failed"] | None = None,
                   include_unverified_keys: bool = False):
    out = svc.list_materials(db, user, level=level, category=category, q=q, status=status,
                             include_unverified=include_unverified_keys)
    db.commit()  # registrasi materi baru (sinkronisasi idempotent)
    return out


@router.get("/catalog", response_model=LearningCatalog)
def catalog(user: CurrentUser, db: DbSession, level: int = Query(ge=1, le=5),
            q: str | None = Query(default=None, max_length=120), include_unverified_keys: bool = False):
    """Learning Materials per level: jumlah soal siap belajar per kategori dari materi yang ditransfer dari
    Question Bank. Hanya jumlah dan judul, tanpa isi soal. `q` mencari judul/folder/sumber di server."""
    out = catalog_svc.catalog(db, user, level, q=q, include_unverified=include_unverified_keys)
    db.commit()
    return out


@router.post("/session/count", response_model=CatalogCountOut)
def count_catalog_session(body: CatalogSessionIn, user: CurrentUser, db: DbSession):
    """Jumlah soal yang cocok dengan Learning Setup, dihitung dengan aturan yang sama seperti Start Learning."""
    out = catalog_svc.count_matching(db, user, body)
    db.commit()
    return out


@router.post("/session", response_model=CatalogSessionOut)
def start_catalog_session(body: CatalogSessionIn, user: CurrentUser, db: DbSession):
    """Start Learning: sesi berisi HANYA kategori yang dipilih (1 sampai 5) pada level terpilih."""
    out = catalog_svc.start_session(db, user, body)
    db.commit()
    return out


@router.get("/{material_id}", response_model=MaterialDetail)
def get_material(material_id: uuid.UUID, user: CurrentUser, db: DbSession, include_unverified_keys: bool = False):
    out = svc.detail(db, user, material_id, include_unverified_keys)
    db.commit()
    return out


@router.patch("/{material_id}", response_model=MaterialOut)
def patch_material(material_id: uuid.UUID, body: MaterialPatch, user: CurrentUser, db: DbSession):
    m = svc.patch(db, user, material_id, body)
    db.commit()
    return svc._material_out(db, user, m)


@router.post("/{material_id}/session", response_model=MaterialSessionOut)
def start_session(material_id: uuid.UUID, body: MaterialSessionIn, user: CurrentUser, db: DbSession):
    s, resumed = svc.start_session(db, user, material_id, include_unverified=body.include_unverified_keys,
                                   restart=body.restart)
    db.commit()
    return MaterialSessionOut(session_id=s.id, resumed=resumed)
