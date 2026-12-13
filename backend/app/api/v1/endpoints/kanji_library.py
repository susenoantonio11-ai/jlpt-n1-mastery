"""Kanji Library per level JLPT: daftar N5-N1 (+ di luar daftar), detail, status belajar, bookmark, flashcard, kuis,
terjemahan Indonesia (AI berlabel), dan ekspor. Level = perkiraan komunitas (daftar J. Waller), bukan resmi."""
from typing import Literal

from fastapi import APIRouter, Path, Query, Response

from app.api.deps import CurrentUser, DbSession
from app.schemas.kanji_library import (
    BookmarkIn, KanjiCardList, KanjiDetailOut, KanjiOverview, QuizOut, ReviewIn, ReviewOut, StatusIn, StudyListOut,
    TranslateOut,
)
from app.services import kanji_library_service as svc

router = APIRouter(prefix="/kanji-library", tags=["kanji-library"])
LevelQ = Query(ge=0, le=5, description="1-5 = N1-N5, 0 = di luar daftar Waller")
Char = Path(min_length=1, max_length=1)


@router.get("/overview", response_model=KanjiOverview)
def overview(user: CurrentUser, db: DbSession):
    return svc.overview(db, user)


@router.get("/kanji", response_model=KanjiCardList)
def list_kanji(user: CurrentUser, db: DbSession, level: int = Query(default=5, ge=-1, le=5),
               q: str | None = Query(default=None, max_length=40),
               status: Literal["not_started", "learning", "mastered", "review"] | None = None,
               strokes_min: int | None = Query(default=None, ge=1, le=64), strokes_max: int | None = Query(default=None, ge=1, le=64),
               category: Literal["jouyou", "jinmeiyou", "other"] | None = None, bookmarked: bool | None = None,
               sort: Literal["frequency", "strokes", "strokes_desc"] = "frequency",
               page: int = Query(default=1, ge=1), page_size: int = Query(default=60, ge=1, le=240)):
    """level -1 = semua level (untuk pencarian global)."""
    return svc.list_kanji(db, user, level, q, status, strokes_min, strokes_max, category, bookmarked, sort, page, page_size)


@router.get("/kanji/{char}", response_model=KanjiDetailOut)
def detail(user: CurrentUser, db: DbSession, char: str = Char):
    return svc.detail(db, user, char)


@router.post("/kanji/{char}/status", response_model=KanjiDetailOut)
def set_status(body: StatusIn, user: CurrentUser, db: DbSession, char: str = Char):
    out = svc.set_status(db, user, char, body.status)
    db.commit()
    return out


@router.post("/kanji/{char}/bookmark", response_model=KanjiDetailOut)
def bookmark(body: BookmarkIn, user: CurrentUser, db: DbSession, char: str = Char):
    out = svc.set_bookmark(db, user, char, body.bookmarked)
    db.commit()
    return out


@router.post("/kanji/{char}/review", response_model=ReviewOut)
def review(body: ReviewIn, user: CurrentUser, db: DbSession, char: str = Char):
    """Nilai satu kanji (flashcard, kuis, atau latihan menulis). SM-2 yang sama dengan Kosakata & Kanji."""
    out = svc.review(db, user, char, body.grade)
    db.commit()
    return out


@router.get("/study", response_model=StudyListOut)
def study(user: CurrentUser, db: DbSession, level: int = LevelQ,
          source: Literal["due", "new", "bookmark", "all"] = "all", limit: int = Query(default=20, ge=1, le=50)):
    items, due = svc.study_list(db, user, level, source, limit)
    return StudyListOut(items=items, total_due=due)


@router.get("/quiz", response_model=QuizOut)
def quiz(user: CurrentUser, db: DbSession, level: int = LevelQ, mode: Literal["meaning", "reading"] = "meaning",
         source: Literal["all", "wrong", "bookmark", "studied"] = "all", n: int = Query(default=10, ge=1, le=30),
         seed: int | None = None):
    return svc.quiz(db, user, level, mode, source, n, seed)


@router.post("/translate", response_model=TranslateOut)
def translate(user: CurrentUser, db: DbSession, level: int | None = Query(default=None, ge=0, le=5),
              char: str | None = Query(default=None, min_length=1, max_length=1)):
    """Lengkapi arti Indonesia dengan AI (maksimal 20 kanji per panggilan, berlabel perlu dicek). Memakai kuota AI."""
    out = svc.translate(db, user, level, char)
    db.commit()
    return out


@router.get("/export")
def export(user: CurrentUser, db: DbSession, fmt: Literal["csv", "json"] = Query(default="csv", alias="format"),
           level: int | None = Query(default=None, ge=0, le=5)):
    body, mime = svc.export(db, level, fmt)
    name = f"manabi-kanji-{'N' + str(level) if level else 'luar-daftar' if level == 0 else 'semua'}.{fmt}"
    return Response(body, media_type=f"{mime}; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{name}"'})
