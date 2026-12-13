import uuid

from fastapi import APIRouter, Query, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.practice import (
    AnswerIn, AvailabilityOut, MarkIn, PracticeCountOut, MockAvailabilityOut, MockCreate, MockScope, PracticeCreate, SessionBrief,
    SessionOut, TickIn, TimerOut,
)
from app.services import mock_exam_service as mock
from app.services import practice_service as svc

router = APIRouter(prefix="/practice", tags=["practice"])


@router.get("/availability", response_model=AvailabilityOut)
def availability(user: CurrentUser, db: DbSession, include_unverified_keys: bool = False):
    return svc.availability(db, user, include_unverified_keys)


@router.post("/count", response_model=PracticeCountOut)
def count(body: PracticeCreate, user: CurrentUser, db: DbSession):
    """Pratinjau jumlah soal yang cocok sebelum sesi dibuat (mode + semua filter)."""
    return svc.count_matching(db, user, body)


@router.get("/sessions", response_model=list[SessionBrief])
def sessions(user: CurrentUser, db: DbSession, limit: int = Query(default=30, ge=1, le=100)):
    return svc.list_sessions(db, user, limit)


@router.post("/sessions", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def create(body: PracticeCreate, user: CurrentUser, db: DbSession):
    s = svc.create_practice(db, user, body)
    db.commit()
    return svc.session_out(db, user, s)


@router.post("/mock/availability", response_model=MockAvailabilityOut)
def mock_availability(body: MockScope, user: CurrentUser, db: DbSession):
    return mock.availability(db, user, body)


@router.post("/mock", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def create_mock(body: MockCreate, user: CurrentUser, db: DbSession):
    s = mock.create(db, user, body)
    db.commit()
    return svc.session_out(db, user, s)


@router.post("/sessions/{sid}/tick", response_model=TimerOut)
def tick(sid: uuid.UUID, body: TickIn, user: CurrentUser, db: DbSession):
    """Detak timer mock per bagian. resume=true saat halaman ujian dibuka lagi (waktu selama pergi tidak dihitung)."""
    s = svc.own(db, user, sid)
    if not mock.is_v2(s):
        raise svc._err(422, "not_sectioned", "Sesi ini tidak memakai timer per bagian.")
    mock.tick(db, user, s, resume=body.resume)
    db.commit()
    return mock.timer_out(s)


@router.post("/sessions/{sid}/next-section", response_model=SessionOut)
def next_section(sid: uuid.UUID, user: CurrentUser, db: DbSession):
    s = svc.own(db, user, sid)
    mock.next_section(db, user, s)
    db.commit()
    return svc.session_out(db, user, s)


@router.post("/sessions/{sid}/analysis", response_model=SessionOut)
def analysis(sid: uuid.UUID, user: CurrentUser, db: DbSession):
    s = svc.own(db, user, sid)
    mock.analyze(db, user, s)
    db.commit()
    return svc.session_out(db, user, s)


@router.get("/sessions/{sid}", response_model=SessionOut)
def get_session(sid: uuid.UUID, user: CurrentUser, db: DbSession):
    s = svc.own(db, user, sid)
    if svc.expire_if_needed(db, user, s):
        db.commit()
    return svc.session_out(db, user, s)


@router.post("/sessions/{sid}/answers", response_model=SessionOut)
def answer(sid: uuid.UUID, body: AnswerIn, user: CurrentUser, db: DbSession):
    s = svc.own(db, user, sid)
    svc.answer(db, user, s, body.question_id, body.option_id, body.time_spent_ms)
    db.commit()
    return svc.session_out(db, user, s)


@router.post("/sessions/{sid}/mark", response_model=SessionOut)
def mark(sid: uuid.UUID, body: MarkIn, user: CurrentUser, db: DbSession):
    s = svc.own(db, user, sid)
    svc.mark(db, s, body.question_id, body.marked)
    db.commit()
    return svc.session_out(db, user, s)


@router.post("/sessions/{sid}/submit", response_model=SessionOut)
def submit(sid: uuid.UUID, user: CurrentUser, db: DbSession):
    s = svc.own(db, user, sid)
    svc.submit(db, user, s)
    db.commit()
    return svc.session_out(db, user, s)


@router.post("/sessions/{sid}/abandon", response_model=SessionOut)
def abandon(sid: uuid.UUID, user: CurrentUser, db: DbSession):
    s = svc.own(db, user, sid)
    svc.abandon(db, s)
    db.commit()
    return svc.session_out(db, user, s)
