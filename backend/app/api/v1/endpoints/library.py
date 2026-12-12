from typing import Literal

from fastapi import APIRouter, Query

from app.api.deps import CurrentUser, DbSession
from app.models.enums import CollectionStatus
from app.schemas.library import KanjiDetail, KanjiList, VocabDetail, VocabList
from app.services import library_service as svc

router = APIRouter(prefix="/library", tags=["library"])


@router.get("/vocabulary", response_model=VocabList)
def vocabulary(user: CurrentUser, db: DbSession, q: str | None = Query(default=None, max_length=64),
               saved: bool | None = None, limit: int = Query(default=60, ge=1, le=200),
               offset: int = Query(default=0, ge=0), status: CollectionStatus | None = None,
               pos: str | None = Query(default=None, max_length=20), jlpt: int | None = Query(default=None, ge=1, le=5),
               sort: Literal["frequent", "recent"] = "frequent"):
    return svc.list_vocabulary(db, user, q, saved, limit, offset, status.value if status else None, pos, jlpt, sort)


@router.get("/vocabulary/detail", response_model=VocabDetail)
def vocabulary_detail(user: CurrentUser, db: DbSession, word: str = Query(min_length=1, max_length=64)):
    return svc.vocabulary_detail(db, user, word)


@router.get("/kanji", response_model=KanjiList)
def kanji(user: CurrentUser, db: DbSession, q: str | None = Query(default=None, max_length=64),
          with_info: bool = False, limit: int = Query(default=120, ge=1, le=500), offset: int = Query(default=0, ge=0),
          status: CollectionStatus | None = None, sort: Literal["frequent", "recent"] = "frequent"):
    return svc.list_kanji(db, user, q, with_info, limit, offset, status.value if status else None, sort)


@router.get("/kanji/{char}", response_model=KanjiDetail)
def kanji_detail(char: str, user: CurrentUser, db: DbSession):
    return svc.kanji_detail(db, user, char)


@router.post("/kanji/{char}/explain", response_model=KanjiDetail)
def explain_kanji(char: str, user: CurrentUser, db: DbSession):
    """Buat (atau buat ulang) penjelasan lengkap kanji dengan AI. Memakai kuota AI."""
    out = svc.explain_kanji(db, user, char)
    db.commit()
    return out
