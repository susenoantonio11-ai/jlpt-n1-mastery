"""Vocabulary Library: database kosakata JLPT N5-N1 (set 100 kata) + koleksi pribadi + belajar (flashcard SM-2)."""
import uuid
from typing import Literal

from fastapi import APIRouter, File, Query, Response, UploadFile, status

from app.api.deps import CurrentUser, DbSession
from app.models.enums import CollectionStatus, VocabSource
from app.schemas.vocab import (
    GradeIn, GradeOut, ImportOut, MyWordIn, MyWordPatch, Overview, ProgressOut, SetCreateIn, SetList, SetOut, StateIn,
    StudySession, TranslateOut, WordDetail, WordList,
)
from app.services import vocab_service as svc

router = APIRouter(prefix="/vocab", tags=["vocabulary"])
Level = Query(ge=1, le=5)
MAX_CSV = 2 * 1024 * 1024


@router.get("/overview", response_model=Overview)
def overview(user: CurrentUser, db: DbSession):
    return svc.overview(db, user)


@router.get("/progress", response_model=ProgressOut)
def progress(user: CurrentUser, db: DbSession):
    return svc.progress(db, user)


@router.get("/sets", response_model=SetList)
def sets(user: CurrentUser, db: DbSession, level: int = Level, personal: bool = False):
    return svc.list_sets(db, user, level, personal)


@router.post("/sets", response_model=SetOut, status_code=status.HTTP_201_CREATED)
def create_set(body: SetCreateIn, user: CurrentUser, db: DbSession):
    out = svc.create_set(db, user, body.level, body.title)
    db.commit()
    return out


@router.get("/sets/{set_id}", response_model=SetOut)
def get_set(set_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.get_set(db, user, set_id)


@router.get("/sets/{set_id}/words", response_model=WordList)
def set_words(set_id: uuid.UUID, user: CurrentUser, db: DbSession, q: str | None = Query(default=None, max_length=64),
              status: Literal["new", "learning", "familiar", "mastered", "uncollected"] | None = None,
              category: str | None = Query(default=None, max_length=20), bookmarked: bool | None = None):
    return svc.set_words(db, user, set_id, q, status, category, bookmarked)


@router.post("/sets/{set_id}/translate", response_model=TranslateOut)
def translate_set(set_id: uuid.UUID, user: CurrentUser, db: DbSession):
    """Lengkapi arti Indonesia dan terjemahan contoh dengan AI (maksimal 25 kata per panggilan). Memakai kuota AI."""
    out = svc.translate_set(db, user, set_id)
    db.commit()
    return out


@router.get("/words", response_model=WordList)
def search(user: CurrentUser, db: DbSession, q: str | None = Query(default=None, max_length=64),
           level: int | None = Query(default=None, ge=1, le=5), category: str | None = Query(default=None, max_length=20),
           limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0)):
    return svc.search_database(db, user, q, level, category, limit, offset)


@router.get("/words/{vocabulary_id}", response_model=WordDetail)
def word(vocabulary_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.word_detail(db, user, vocabulary_id)


@router.post("/words/{vocabulary_id}/collect", response_model=WordDetail)
def collect(vocabulary_id: uuid.UUID, user: CurrentUser, db: DbSession, response: Response):
    _, created = svc.collect(db, user, vocabulary_id)
    db.commit()
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return svc.word_detail(db, user, vocabulary_id)


@router.put("/words/{vocabulary_id}/state", response_model=WordDetail)
def word_state(vocabulary_id: uuid.UUID, body: StateIn, user: CurrentUser, db: DbSession):
    out = svc.set_state(db, user, vocabulary_id, body)
    db.commit()
    return out


@router.get("/my", response_model=WordList)
def my_words(user: CurrentUser, db: DbSession, q: str | None = Query(default=None, max_length=64),
             level: int | None = Query(default=None, ge=0, le=5, description="0 = tanpa level"),
             set_id: uuid.UUID | None = None, source: VocabSource | None = None, status: CollectionStatus | None = None,
             category: str | None = Query(default=None, max_length=20), bookmarked: bool | None = None,
             sort: Literal["recent", "term", "level"] = "recent",
             limit: int = Query(default=50, ge=1, le=200), offset: int = Query(default=0, ge=0)):
    return svc.my_words(db, user, q, level, set_id, source.value if source else None, status.value if status else None,
                        category, bookmarked, sort, limit, offset)


@router.post("/my", response_model=WordDetail, status_code=status.HTTP_201_CREATED)
def create_word(body: MyWordIn, user: CurrentUser, db: DbSession):
    out = svc.create_word(db, user, body)
    db.commit()
    return out


@router.get("/my/export.csv")
def export_csv(user: CurrentUser, db: DbSession):
    return Response(svc.export_csv(db, user), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="kosakata-saya.csv"'})


@router.post("/my/import", response_model=ImportOut)
async def import_csv(user: CurrentUser, db: DbSession, file: UploadFile = File(...)):
    raw = await file.read(MAX_CSV + 1)
    if len(raw) > MAX_CSV:
        raise svc._err(413, "file_too_large", "File CSV maksimal 2 MB.")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        raise svc._err(422, "bad_encoding", "Simpan file CSV dengan encoding UTF-8.") from None
    out = svc.import_csv(db, user, text)
    db.commit()
    return out


@router.get("/my/{card_id}", response_model=WordDetail)
def my_word(card_id: uuid.UUID, user: CurrentUser, db: DbSession):
    return svc.card_detail(db, user, card_id)


@router.patch("/my/{card_id}", response_model=WordDetail)
def update_word(card_id: uuid.UUID, body: MyWordPatch, user: CurrentUser, db: DbSession):
    out = svc.update_word(db, user, card_id, body)
    db.commit()
    return out


@router.delete("/my/{card_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_word(card_id: uuid.UUID, user: CurrentUser, db: DbSession):
    svc.delete_word(db, user, card_id)
    db.commit()


@router.get("/study", response_model=StudySession)
def study(user: CurrentUser, db: DbSession, mode: Literal["set", "random", "daily", "incorrect", "due"] = "daily",
          set_id: uuid.UUID | None = None, level: int | None = Query(default=None, ge=1, le=5),
          limit: int = Query(default=20, ge=1, le=100)):
    return StudySession(mode=mode, items=svc.study_session(db, user, mode, set_id, level, limit))


@router.post("/study/grade", response_model=GradeOut)
def grade(body: GradeIn, user: CurrentUser, db: DbSession):
    out = svc.grade(db, user, body.vocabulary_id, body.card_id, body.grade)
    db.commit()
    return out
