"""Study Planner. Rencana dibuat dari tanggal ujian, hari belajar, target harian, dan akurasi per kategori
(kategori dengan akurasi lebih rendah mendapat porsi lebih banyak). Penjadwalan sepenuhnya berbasis aturan
(deterministik), bukan AI. Progres item dihitung dari jawaban nyata pada tanggal itu, ditambah centang manual.

Jam sesi tidak disimpan per item: dihitung dari preferensi rencana (jam mulai, durasi sesi, jeda) yang
disimpan di study_plans.weekly_schedule, jadi mengubah preferensi langsung menggeser semua sesi tanpa migration.
Semua jam dihitung di zona waktu user (user_settings.timezone) lalu dikirim sebagai datetime ber-offset."""
import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import case, delete, func, select, update
from sqlalchemy.orm import Session

from app.models import ExamSession, LearningProgress, Question, StudyPlan, StudyPlanItem, User, UserAnswer
from app.models.enums import Category, ExamStatus, LearningItemType, PlanItemKind, PracticeMode
from app.schemas.planner import (
    CategoryAccuracy, DraftItem, ItemPatch, KindProgress, PlanCreate, PlanItemOut, PlannerOut, PlannerSummary, PlanOut,
    PlanPreviewOut, PlanSettingsPatch,
)
from app.services.streak import compute_streak

MAX_WEEKS = 16
MIN_CAT_ANSWERS = 10
MOCK_MIN_MINUTES = 90
STUDY_CATS = [Category.KANJI, Category.VOCABULARY, Category.GRAMMAR, Category.READING]
CAT_TITLE = {Category.KANJI: "Latihan kanji 漢字", Category.VOCABULARY: "Latihan kosakata 語彙",
             Category.GRAMMAR: "Latihan tata bahasa 文法", Category.READING: "Latihan membaca 読解",
             Category.LISTENING: "Latihan mendengar 聴解"}
# Urutan sesi dalam satu hari: review dulu sebagai pemanasan, lalu latihan kategori, mock exam terakhir.
KIND_ORDER = {PlanItemKind.REVIEW: 0, PlanItemKind.VOCABULARY: 1, PlanItemKind.KANJI: 2, PlanItemKind.GRAMMAR: 3,
              PlanItemKind.READING: 4, PlanItemKind.LISTENING: 5, PlanItemKind.MOCK_EXAM: 6}
DEFAULT_PREFS = {"jlpt_level": 1, "start_time": "19:00", "session_minutes": 45, "break_minutes": 10,
                 "intensity": "normal", "reminder_minutes": 15}
DAY_NAMES = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"]


def _err(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


def _tz(user: User) -> tuple[str, ZoneInfo]:
    name = user.settings.timezone if user.settings else "Asia/Jakarta"
    return name, ZoneInfo(name)


def _today(user: User) -> date:
    return datetime.now(UTC).astimezone(_tz(user)[1]).date()


def prefs(plan: StudyPlan | None) -> dict:
    ws = dict(plan.weekly_schedule or {}) if plan else {}
    return {k: ws.get(k, v) for k, v in DEFAULT_PREFS.items()}


def _accuracy(db: Session, user: User) -> dict[Category, tuple[int, int]]:
    rows = db.execute(
        select(Question.category, func.count(UserAnswer.id), func.sum(case((UserAnswer.is_correct, 1), else_=0)))
        .join(Question, Question.id == UserAnswer.question_id)
        .where(UserAnswer.user_id == user.id).group_by(Question.category)
    ).all()
    return {r[0]: (r[1], int(r[2] or 0)) for r in rows}


def _weights(acc_rows: dict[Category, tuple[int, int]], focus: list[Category]) -> tuple[dict[Category, float], dict[Category, float]]:
    """Bobot = 1 + (1 - akurasi) bila data cukup (>= 10 jawaban). Return (bobot, akurasi yang dipakai)."""
    cats = list(dict.fromkeys(focus)) if focus else STUDY_CATS
    acc = {c: v[1] / v[0] for c, v in acc_rows.items() if v[0] >= MIN_CAT_ANSWERS and c in cats}
    return {c: (1 + (1 - acc[c]) if c in acc else 1.0) for c in cats}, acc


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


@dataclass
class _Draft:
    title: str
    today: date
    exam: date
    days: list[int]
    schedule: dict
    items: list[tuple[date, PlanItemKind, str, int | None]]
    weights: dict[Category, float]
    acc: dict[Category, float]


def _draft(db: Session, user: User, data: PlanCreate) -> _Draft:
    today = _today(user)
    if data.exam_date <= today:
        raise _err(422, "bad_exam_date", "Tanggal ujian harus setelah hari ini")
    if data.exam_date > today + timedelta(days=730):
        raise _err(422, "bad_exam_date", "Tanggal ujian maksimal 2 tahun dari sekarang")
    days = sorted(set(d for d in data.study_days if 0 <= d <= 6))
    if not days:
        raise _err(422, "bad_days", "Pilih minimal satu hari belajar")
    last = min(data.exam_date - timedelta(days=1), today + timedelta(weeks=MAX_WEEKS))
    dates = [today + timedelta(days=i) for i in range((last - today).days + 1) if (today + timedelta(days=i)).weekday() in days]
    final_week = data.exam_date - timedelta(days=7)
    review_n = max(5, data.daily_questions // 4)
    cat_n = data.daily_questions - review_n
    weights, acc = _weights(_accuracy(db, user), list(data.focus))
    rotation = _rotation(weights, len(dates))

    items: list[tuple[date, PlanItemKind, str, int | None]] = []
    week_idx: dict[date, int] = {}
    for i, d in enumerate(dates):
        items.append((d, PlanItemKind.REVIEW, "Review SRS (soal jatuh tempo)", review_n))
        ws = d - timedelta(days=d.weekday())
        week_idx.setdefault(ws, len(week_idx))
        is_last_study_day = i == len(dates) - 1 or (dates[i + 1] - timedelta(days=dates[i + 1].weekday())) != ws
        mock_week = week_idx[ws] % data.mock_every_weeks == data.mock_every_weeks - 1
        if d >= final_week:
            if is_last_study_day or d == dates[-1]:
                items.append((d, PlanItemKind.MOCK_EXAM, "Mock exam penuh", 1))
            continue
        if is_last_study_day and mock_week:
            items.append((d, PlanItemKind.MOCK_EXAM, "Mock exam mini", 1))
        else:
            c = rotation[i]
            items.append((d, PlanItemKind(c.value), CAT_TITLE[c], cat_n))

    schedule = {"study_days": days, "daily_questions": data.daily_questions, "focus": [c.value for c in data.focus],
                "mock_every_weeks": data.mock_every_weeks, "exam_date": data.exam_date.isoformat(),
                "jlpt_level": data.jlpt_level, "start_time": data.start_time, "session_minutes": data.session_minutes,
                "break_minutes": data.break_minutes, "intensity": data.intensity, "reminder_minutes": data.reminder_minutes}
    title = data.title or f"Menuju JLPT N{data.jlpt_level} {data.exam_date:%d-%m-%Y}"
    return _Draft(title, today, data.exam_date, days, schedule, items, weights, acc)


def _minutes(kind: PlanItemKind, p: dict) -> int:
    return max(p["session_minutes"], MOCK_MIN_MINUTES) if kind == PlanItemKind.MOCK_EXAM else p["session_minutes"]


def _slots(day_items: list, kind_of, p: dict, tz: ZoneInfo) -> dict[int, tuple[datetime, datetime, int]]:
    """Jam mulai/selesai per item dalam satu hari, berurutan dari jam mulai dengan jeda di antaranya."""
    hh, mm = (int(x) for x in p["start_time"].split(":"))
    out: dict[int, tuple[datetime, datetime, int]] = {}
    cursor: datetime | None = None
    for idx in sorted(range(len(day_items)), key=lambda k: (KIND_ORDER.get(kind_of(day_items[k]), 9), k)):
        it = day_items[idx]
        if cursor is None:
            d = it[0] if isinstance(it, tuple) else it.scheduled_for
            cursor = datetime.combine(d, time(hh, mm), tz)
        n = _minutes(kind_of(it), p)
        out[idx] = (cursor, cursor + timedelta(minutes=n), n)
        cursor = cursor + timedelta(minutes=n + p["break_minutes"])
    return out


def _timed(items: list, kind_of, date_of, p: dict, tz: ZoneInfo) -> dict[int, tuple[datetime, datetime, int]]:
    by_day: dict[date, list[int]] = {}
    for i, it in enumerate(items):
        by_day.setdefault(date_of(it), []).append(i)
    out: dict[int, tuple[datetime, datetime, int]] = {}
    for idxs in by_day.values():
        slots = _slots([items[i] for i in idxs], kind_of, p, tz)
        for local, glob in enumerate(idxs):
            out[glob] = slots[local]
    return out


def preview_plan(db: Session, user: User, data: PlanCreate) -> PlanPreviewOut:
    dr = _draft(db, user, data)
    _, tz = _tz(user)
    times = _timed(dr.items, lambda x: x[1], lambda x: x[0], dr.schedule, tz)
    items = [DraftItem(scheduled_for=d, kind=k, title=t, target_count=n, start_at=times[i][0], end_at=times[i][1],
                       minutes=times[i][2]) for i, (d, k, t, n) in enumerate(dr.items)]
    by_kind: dict[str, int] = {}
    for it in items:
        by_kind[it.kind.value] = by_kind.get(it.kind.value, 0) + 1
    study_dates = sorted({it.scheduled_for for it in items})
    end = study_dates[-1] if study_dates else dr.today
    return PlanPreviewOut(
        title=dr.title, starts_on=dr.today, ends_on=dr.exam, weeks=((end - dr.today).days // 7) + 1 if study_dates else 0,
        study_days=len(study_dates), total_items=len(items), total_minutes=sum(i.minutes for i in items), by_kind=by_kind,
        weights={c.value: round(w, 2) for c, w in dr.weights.items()},
        accuracy_used={c.value: round(a * 100, 1) for c, a in dr.acc.items()},
        method="rule_based", items=items,
    )


def create_plan(db: Session, user: User, data: PlanCreate) -> StudyPlan:
    dr = _draft(db, user, data)
    db.execute(update(StudyPlan).where(StudyPlan.user_id == user.id, StudyPlan.is_active.is_(True)).values(is_active=False))
    plan = StudyPlan(user_id=user.id, title=dr.title, starts_on=dr.today, ends_on=dr.exam, is_active=True,
                     weekly_schedule=dr.schedule)
    db.add(plan)
    db.flush()
    for d, k, t, n in dr.items:
        db.add(StudyPlanItem(plan_id=plan.id, scheduled_for=d, kind=k, title=t, target_count=n))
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


def _item_out(i: StudyPlanItem, prog: dict, slot: tuple[datetime, datetime, int]) -> PlanItemOut:
    p = prog.get((i.scheduled_for, i.kind.value), 0)
    done = i.completed_at is not None or (i.target_count is not None and p >= i.target_count)
    return PlanItemOut(id=i.id, scheduled_for=i.scheduled_for, kind=i.kind, title=i.title, target_count=i.target_count,
                       progress=p, done=done, manual_done=i.completed_at is not None, href=_href(i),
                       start_at=slot[0], end_at=slot[1], minutes=slot[2])


def plan_items_out(db: Session, user: User, plan: StudyPlan) -> list[PlanItemOut]:
    """Semua item rencana (urut waktu) lengkap dengan progres dan jam sesi."""
    tzname, tz = _tz(user)
    rows = db.scalars(select(StudyPlanItem).where(StudyPlanItem.plan_id == plan.id)).all()
    today = _today(user)
    hi = max([r.scheduled_for for r in rows] + [today])
    prog = _progress(db, user, tzname, plan.starts_on, hi)
    slots = _timed(list(rows), lambda x: x.kind, lambda x: x.scheduled_for, prefs(plan), tz)
    outs = [_item_out(r, prog, slots[i]) for i, r in enumerate(rows)]
    return sorted(outs, key=lambda o: o.start_at)


def _streak(db: Session, user: User, tzname: str, today: date) -> tuple[int, int, bool]:
    day = func.date(func.timezone(tzname, UserAnswer.answered_at))
    days = db.scalars(select(day).where(UserAnswer.user_id == user.id).group_by(day)).all()
    return compute_streak(days, today)


def _summary(db: Session, user: User, tzname: str, today: date, outs: list[PlanItemOut]) -> PlannerSummary:
    cur, longest, studied = _streak(db, user, tzname, today)
    ws = today - timedelta(days=today.weekday())
    week = [o for o in outs if ws <= o.scheduled_for < ws + timedelta(days=7)]
    by_kind: dict[PlanItemKind, list[int]] = {}
    for o in outs:
        k = by_kind.setdefault(o.kind, [0, 0, 0, 0])
        k[0] += 1
        k[1] += o.done
        if o.scheduled_for < today:
            k[2] += 1
            k[3] += o.done
    acc = _accuracy(db, user)
    return PlannerSummary(
        streak_current=cur, streak_longest=longest, studied_today=studied,
        sessions_done=sum(o.done for o in outs),
        sessions_missed=sum(1 for o in outs if o.scheduled_for < today and not o.done),
        minutes_done=sum(o.minutes for o in outs if o.done),
        week_total=len(week), week_done=sum(o.done for o in week),
        week_minutes_planned=sum(o.minutes for o in week), week_minutes_done=sum(o.minutes for o in week if o.done),
        by_kind=[KindProgress(kind=k, total=v[0], done=v[1], past=v[2], past_done=v[3])
                 for k, v in sorted(by_kind.items(), key=lambda kv: KIND_ORDER.get(kv[0], 9))],
        accuracy=[CategoryAccuracy(category=c, answered=acc.get(c, (0, 0))[0], correct=acc.get(c, (0, 0))[1],
                                   accuracy_pct=round(acc[c][1] / acc[c][0] * 100, 1) if acc.get(c, (0, 0))[0] else None)
                  for c in Category],
    )


def planner(db: Session, user: User, start: date | None, days: int) -> PlannerOut:
    tzname, _ = _tz(user)
    now = datetime.now(UTC)
    today = _today(user)
    due = db.scalar(select(func.count()).where(LearningProgress.user_id == user.id,
                                               LearningProgress.item_type == LearningItemType.QUESTION,
                                               LearningProgress.due_at <= now)) or 0
    plan = _active(db, user)
    if plan is None:
        return PlannerOut(today=today, timezone=tzname, plan=None, items=[], today_items=[], srs_due=due,
                          summary=_summary(db, user, tzname, today, []))
    start = start or today - timedelta(days=today.weekday())
    end = start + timedelta(days=days - 1)
    outs = plan_items_out(db, user, plan)
    past = [o for o in outs if o.scheduled_for < today]
    exam = plan.ends_on
    return PlannerOut(
        today=today, timezone=tzname, srs_due=due,
        items=[o for o in outs if start <= o.scheduled_for <= end],
        today_items=[o for o in outs if o.scheduled_for == today],
        summary=_summary(db, user, tzname, today, outs),
        plan=PlanOut(id=plan.id, title=plan.title, starts_on=plan.starts_on, ends_on=plan.ends_on,
                     weekly_schedule={**plan.weekly_schedule, **prefs(plan)}, created_at=plan.created_at,
                     days_to_exam=(exam - today).days if exam else None, total_items=len(outs),
                     done_items=sum(o.done for o in outs), past_items=len(past), past_done=sum(o.done for o in past)),
    )


def _own_plan(db: Session, user: User, plan_id: uuid.UUID) -> StudyPlan:
    plan = db.scalar(select(StudyPlan).where(StudyPlan.id == plan_id, StudyPlan.user_id == user.id))
    if plan is None:
        raise _err(404, "not_found", "Rencana tidak ditemukan")
    return plan


def update_settings(db: Session, user: User, plan_id: uuid.UUID, data: PlanSettingsPatch) -> None:
    plan = _own_plan(db, user, plan_id)
    patch = data.model_dump(exclude_none=True)
    if "title" in patch:
        plan.title = patch.pop("title")
    if patch:
        plan.weekly_schedule = {**(plan.weekly_schedule or {}), **patch}  # dict baru supaya JSONB terdeteksi berubah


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


# ---------- Ekspor iCalendar (RFC 5545) ----------

def _ics_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _fold(line: str) -> list[str]:
    """Lipat baris > 75 oktet tanpa memotong karakter UTF-8 (RFC 5545 bagian 3.1)."""
    out, cur, size = [], "", 0
    for ch in line:
        n = len(ch.encode())
        if size + n > (75 if not out else 74):
            out.append(cur)
            cur, size = "", 0
        cur += ch
        size += n
    out.append(cur)
    return [out[0]] + [" " + x for x in out[1:]]


KIND_LABEL = {"review": "Review", "vocabulary": "Kosakata", "kanji": "Kanji", "grammar": "Tata bahasa",
                         "reading": "Membaca", "listening": "Mendengar", "mock_exam": "Mock exam"}


def export_ics(db: Session, user: User) -> tuple[str, int]:
    """File .ics untuk semua sesi rencana aktif mulai hari ini. UID stabil per item, jadi impor ulang
    di aplikasi kalender yang mendukung UID akan memperbarui event, bukan menggandakan."""
    plan = _active(db, user)
    if plan is None:
        raise _err(404, "no_plan", "Belum ada rencana aktif untuk diekspor")
    p = prefs(plan)
    today = _today(user)
    outs = [o for o in plan_items_out(db, user, plan) if o.scheduled_for >= today]
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    fmt = lambda d: d.astimezone(UTC).strftime("%Y%m%dT%H%M%SZ")  # noqa: E731
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MANABI//Study Planner//ID", "CALSCALE:GREGORIAN",
             "METHOD:PUBLISH", f"X-WR-CALNAME:{_ics_escape('MANABI Study Planner')}"]
    for o in outs:
        target = f"Target: {o.target_count} soal. " if o.target_count and o.kind != PlanItemKind.MOCK_EXAM else ""
        desc = f"{KIND_LABEL.get(o.kind.value, o.kind.value)} · {plan.title}. {target}Buka MANABI > Study Planner untuk mulai."
        lines += ["BEGIN:VEVENT", f"UID:{o.id}@manabi-study-planner", f"DTSTAMP:{stamp}", f"DTSTART:{fmt(o.start_at)}",
                  f"DTEND:{fmt(o.end_at)}", f"SUMMARY:{_ics_escape('MANABI · ' + o.title)}",
                  f"DESCRIPTION:{_ics_escape(desc)}", "CATEGORIES:MANABI,JLPT", "TRANSP:OPAQUE"]
        if p["reminder_minutes"]:
            lines += ["BEGIN:VALARM", "ACTION:DISPLAY", f"DESCRIPTION:{_ics_escape(o.title)}",
                      f"TRIGGER:-PT{int(p['reminder_minutes'])}M", "END:VALARM"]
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    folded = [seg for ln in lines for seg in _fold(ln)]
    return "\r\n".join(folded) + "\r\n", len(outs)
