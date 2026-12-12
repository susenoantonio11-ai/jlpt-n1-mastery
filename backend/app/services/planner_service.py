"""Phase 6: Study Planner. Rencana dibuat dari tanggal ujian, hari belajar, target harian, dan
akurasi per kategori (kategori dengan akurasi lebih rendah mendapat porsi lebih banyak).
Progres item dihitung dari jawaban nyata pada tanggal itu, ditambah centang manual."""
import uuid
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import case, delete, func, select, update
from sqlalchemy.orm import Session

from app.models import ExamSession, LearningProgress, Question, StudyPlan, StudyPlanItem, User, UserAnswer
from app.models.enums import Category, ExamStatus, LearningItemType, PlanItemKind, PracticeMode
from app.schemas.planner import ItemPatch, PlanCreate, PlanItemOut, PlannerOut, PlanOut

MAX_WEEKS = 16
MIN_CAT_ANSWERS = 10
STUDY_CATS = [Category.KANJI, Category.VOCABULARY, Category.GRAMMAR, Category.READING]
CAT_TITLE = {Category.KANJI: "Latihan kanji 漢字", Category.VOCABULARY: "Latihan kosakata 語彙",
             Category.GRAMMAR: "Latihan tata bahasa 文法", Category.READING: "Latihan membaca 読解"}
DAY_NAMES = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _tz(user: User) -> tuple[str, ZoneInfo]:
    name = user.settings.timezone if user.settings else "Asia/Jakarta"
    return name, ZoneInfo(name)


def _weights(db: Session, user: User, focus: list[Category]) -> dict[Category, float]:
    """Bobot = 1 + (1 - akurasi) bila data cukup, lalu x1.5 untuk kategori fokus."""
    cats = [c for c in STUDY_CATS if not focus or c in focus]
    rows = db.execute(
        select(Question.category, func.count(UserAnswer.id), func.sum(case((UserAnswer.is_correct, 1), else_=0)))
        .join(Question, Question.id == UserAnswer.question_id)
        .where(UserAnswer.user_id == user.id).group_by(Question.category)
    ).all()
    acc = {r[0]: int(r[2] or 0) / r[1] for r in rows if r[1] >= MIN_CAT_ANSWERS}
    return {c: (1 + (1 - acc[c]) if c in acc else 1.0) for c in cats}


def _rotation(weights: dict[Category, float], n: int) -> list[Category]:
    """Smooth weighted round-robin: urutan deterministik yang proporsional dengan bobot."""
    cur = {c: 0.0 for c in weights}
    total = sum(weights.values())
    out = []
    for _ in range(n):
        for c, w in weights.items():
            cur[c] += w
        best = max(cur, key=lambda c: cur[c])
        cur[best] -= total
        out.append(best)
    return out


def create_plan(db: Session, user: User, data: PlanCreate) -> StudyPlan:
    _, tz = _tz(user)
    today = datetime.now(UTC).astimezone(tz).date()
    if data.exam_date <= today:
        raise _err(422, "bad_exam_date", "Tanggal ujian harus setelah hari ini")
    if data.exam_date > today + timedelta(days=730):
        raise _err(422, "bad_exam_date", "Tanggal ujian maksimal 2 tahun dari sekarang")
    days = sorted(set(d for d in data.study_days if 0 <= d <= 6))
    if not days:
        raise _err(422, "bad_days", "Pilih minimal satu hari belajar")

    db.execute(update(StudyPlan).where(StudyPlan.user_id == user.id, StudyPlan.is_active.is_(True)).values(is_active=False))
    last = min(data.exam_date - timedelta(days=1), today + timedelta(weeks=MAX_WEEKS))
    dates = [today + timedelta(days=i) for i in range((last - today).days + 1) if (today + timedelta(days=i)).weekday() in days]
    final_week = data.exam_date - timedelta(days=7)
    review_n = max(5, data.daily_questions // 4)
    cat_n = data.daily_questions - review_n
    rotation = _rotation(_weights(db, user, list(data.focus)), len(dates))

    plan = StudyPlan(user_id=user.id, title=data.title or f"Menuju JLPT N1 {data.exam_date:%d-%m-%Y}", starts_on=today,
                     ends_on=data.exam_date, is_active=True,
                     weekly_schedule={"study_days": days, "daily_questions": data.daily_questions,
                                      "focus": [c.value for c in data.focus], "mock_every_weeks": data.mock_every_weeks,
                                      "exam_date": data.exam_date.isoformat()})
    db.add(plan)
    db.flush()
    week_idx: dict[date, int] = {}
    for i, d in enumerate(dates):
        db.add(StudyPlanItem(plan_id=plan.id, scheduled_for=d, kind=PlanItemKind.REVIEW, title="Review SRS (soal jatuh tempo)",
                             target_count=review_n))
        ws = d - timedelta(days=d.weekday())
        week_idx.setdefault(ws, len(week_idx))
        is_last_study_day = i == len(dates) - 1 or (dates[i + 1] - timedelta(days=dates[i + 1].weekday())) != ws
        mock_week = week_idx[ws] % data.mock_every_weeks == data.mock_every_weeks - 1
        if d >= final_week:
            if is_last_study_day or d == dates[-1]:
                db.add(StudyPlanItem(plan_id=plan.id, scheduled_for=d, kind=PlanItemKind.MOCK_EXAM, title="Mock exam penuh",
                                     target_count=1))
            continue
        if is_last_study_day and mock_week:
            db.add(StudyPlanItem(plan_id=plan.id, scheduled_for=d, kind=PlanItemKind.MOCK_EXAM, title="Mock exam mini",
                                 target_count=1))
        else:
            c = rotation[i]
            db.add(StudyPlanItem(plan_id=plan.id, scheduled_for=d, kind=PlanItemKind(c.value), title=CAT_TITLE[c],
                                 target_count=cat_n))
    if user.settings:
        user.settings.target_exam_date = data.exam_date
        user.settings.daily_question_target = data.daily_questions
    db.flush()
    return plan


def _active(db: Session, user: User) -> StudyPlan | None:
    return db.scalars(select(StudyPlan).where(StudyPlan.user_id == user.id, StudyPlan.is_active.is_(True))
                      .order_by(StudyPlan.created_at.desc()).limit(1)).first()


def _href(item: StudyPlanItem) -> str:
    if item.kind == PlanItemKind.REVIEW:
        return f"/practice?mode=review&count={item.target_count or 10}"
    if item.kind == PlanItemKind.MOCK_EXAM:
        return "/mock-exam"
    return f"/practice?mode=learning&category={item.kind.value}&count={min(item.target_count or 10, 100)}"


def _progress(db: Session, user: User, tzname: str, d0: date, d1: date) -> dict[tuple[date, str], int]:
    """Jumlah jawaban per (tanggal lokal, kategori), jawaban mode review per tanggal, dan mock selesai per tanggal."""
    tz = ZoneInfo(tzname)
    lo = datetime.combine(d0, time.min, tz).astimezone(UTC)
    hi = datetime.combine(d1 + timedelta(days=1), time.min, tz).astimezone(UTC)
    day = func.date(func.timezone(tzname, UserAnswer.answered_at))
    out: dict[tuple[date, str], int] = {}
    for d, cat, mode, n in db.execute(
        select(day, Question.category, UserAnswer.mode, func.count())
        .join(Question, Question.id == UserAnswer.question_id)
        .where(UserAnswer.user_id == user.id, UserAnswer.answered_at >= lo, UserAnswer.answered_at < hi)
        .group_by(day, Question.category, UserAnswer.mode)
    ).all():
        key = "review" if mode == PracticeMode.REVIEW else cat.value
        out[(d, key)] = out.get((d, key), 0) + n
    mday = func.date(func.timezone(tzname, ExamSession.submitted_at))
    for d, n in db.execute(
        select(mday, func.count()).where(ExamSession.user_id == user.id, ExamSession.mode == PracticeMode.MOCK,
                                         ExamSession.status.in_([ExamStatus.SUBMITTED, ExamStatus.EXPIRED]),
                                         ExamSession.submitted_at >= lo, ExamSession.submitted_at < hi).group_by(mday)
    ).all():
        out[(d, "mock_exam")] = n
    return out


def _item_out(i: StudyPlanItem, prog: dict) -> PlanItemOut:
    p = prog.get((i.scheduled_for, i.kind.value), 0)
    done = i.completed_at is not None or (i.target_count is not None and p >= i.target_count)
    return PlanItemOut(id=i.id, scheduled_for=i.scheduled_for, kind=i.kind, title=i.title, target_count=i.target_count,
                       progress=p, done=done, manual_done=i.completed_at is not None, href=_href(i))


def planner(db: Session, user: User, start: date | None, days: int) -> PlannerOut:
    tzname, tz = _tz(user)
    now = datetime.now(UTC)
    today = now.astimezone(tz).date()
    due = db.scalar(select(func.count()).where(LearningProgress.user_id == user.id,
                                               LearningProgress.item_type == LearningItemType.QUESTION,
                                               LearningProgress.due_at <= now)) or 0
    plan = _active(db, user)
    if plan is None:
        return PlannerOut(today=today, plan=None, items=[], srs_due=due)
    start = start or today - timedelta(days=today.weekday())
    end = start + timedelta(days=days - 1)
    items = db.scalars(select(StudyPlanItem).where(StudyPlanItem.plan_id == plan.id,
                                                   StudyPlanItem.scheduled_for.between(start, end))
                       .order_by(StudyPlanItem.scheduled_for, StudyPlanItem.kind)).all()
    all_items = db.scalars(select(StudyPlanItem).where(StudyPlanItem.plan_id == plan.id)).all()
    prog = _progress(db, user, tzname, min([plan.starts_on, start]), max([end, today]))
    outs_all = [_item_out(i, prog) for i in all_items]
    past = [o for o in outs_all if o.scheduled_for < today]
    exam = plan.ends_on
    return PlannerOut(
        today=today, srs_due=due, items=[_item_out(i, prog) for i in items],
        plan=PlanOut(id=plan.id, title=plan.title, starts_on=plan.starts_on, ends_on=plan.ends_on,
                     weekly_schedule=plan.weekly_schedule, created_at=plan.created_at,
                     days_to_exam=(exam - today).days if exam else None, total_items=len(outs_all),
                     done_items=sum(o.done for o in outs_all), past_items=len(past), past_done=sum(o.done for o in past)),
    )


def patch_item(db: Session, user: User, item_id: uuid.UUID, data: ItemPatch) -> None:
    item = db.scalar(select(StudyPlanItem).join(StudyPlan, StudyPlan.id == StudyPlanItem.plan_id)
                     .where(StudyPlanItem.id == item_id, StudyPlan.user_id == user.id))
    if item is None:
        raise _err(404, "not_found", "Item rencana tidak ditemukan")
    item.completed_at = datetime.now(UTC) if data.completed else None


def delete_plan(db: Session, user: User, plan_id: uuid.UUID) -> None:
    res = db.execute(delete(StudyPlan).where(StudyPlan.id == plan_id, StudyPlan.user_id == user.id))
    if not res.rowcount:
        raise _err(404, "not_found", "Rencana tidak ditemukan")
