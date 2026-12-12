"""Agregasi data dashboard. Semua angka dihitung dari tabel transaksi (user_answers, dll.)
sehingga tidak ada denormalisasi yang bisa 'drift'."""
import uuid
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import and_, case, distinct, func, or_, select
from sqlalchemy.orm import Session

from app.models import (
    GrammarPattern, Question, StudyPlan, StudyPlanItem, User, UserAnswer, question_grammar,
)
from app.models.enums import Category
from app.schemas.dashboard import (
    CategoryPerformance, DailyTarget, DashboardSummary, DayActivity, RecentActivity,
    RecommendedQuestion, Recommendations, ScheduleItem, Streak, Totals, WeakGrammar,
)
from app.services.streak import compute_streak

MIN_GRAMMAR_ATTEMPTS = 3  # rekomendasi hanya dibuat bila data cukup
WEAK_ACCURACY_THRESHOLD = 70.0


def visible_questions_clause(user_id: uuid.UUID):
    return and_(Question.deleted_at.is_(None), or_(Question.owner_id.is_(None), Question.owner_id == user_id))


def _pct(num: int, den: int) -> float | None:
    return round(num * 100.0 / den, 1) if den else None


def _excerpt(text: str, n: int = 40) -> str:
    return text if len(text) <= n else text[: n - 1] + "…"


def build_dashboard(db: Session, user: User) -> DashboardSummary:
    tzname = user.settings.timezone if user.settings else "Asia/Jakarta"
    tz = ZoneInfo(tzname)
    now = datetime.now(UTC)
    today = now.astimezone(tz).date()
    local_day = func.date(func.timezone(tzname, UserAnswer.answered_at))
    vis = visible_questions_clause(user.id)

    # Totals
    available = db.scalar(select(func.count()).select_from(Question).where(vis)) or 0
    total_answers, correct_answers, completed = db.execute(
        select(func.count(UserAnswer.id),
               func.coalesce(func.sum(case((UserAnswer.is_correct, 1), else_=0)), 0),
               func.count(distinct(UserAnswer.question_id)))
        .where(UserAnswer.user_id == user.id)
    ).one()

    # Streak dan aktivitas harian
    day_rows = db.execute(
        select(local_day.label("d"), func.count(), func.sum(case((UserAnswer.is_correct, 1), else_=0)))
        .where(UserAnswer.user_id == user.id).group_by("d")
    ).all()
    per_day = {r[0]: (r[1], int(r[2] or 0)) for r in day_rows}
    current, longest, studied_today = compute_streak(per_day.keys(), today)
    weekly = [
        DayActivity(date=d, answered=per_day.get(d, (0, 0))[0], correct=per_day.get(d, (0, 0))[1])
        for d in (today - timedelta(days=i) for i in range(6, -1, -1))
    ]
    target = user.settings.daily_question_target if user.settings else 20
    answered_today = per_day.get(today, (0, 0))[0]

    # Performa per kategori
    avail_by_cat = dict(db.execute(select(Question.category, func.count()).where(vis).group_by(Question.category)).all())
    perf_rows = db.execute(
        select(Question.category, func.count(UserAnswer.id), func.sum(case((UserAnswer.is_correct, 1), else_=0)))
        .join(Question, Question.id == UserAnswer.question_id)
        .where(UserAnswer.user_id == user.id).group_by(Question.category)
    ).all()
    perf = {r[0]: (r[1], int(r[2] or 0)) for r in perf_rows}
    categories = [
        CategoryPerformance(category=c, available=avail_by_cat.get(c, 0), answered=perf.get(c, (0, 0))[0],
                            correct=perf.get(c, (0, 0))[1], accuracy_pct=_pct(perf.get(c, (0, 0))[1], perf.get(c, (0, 0))[0]))
        for c in Category
    ]

    # Grammar terlemah (hanya pola dengan percobaan >= MIN_GRAMMAR_ATTEMPTS)
    g_correct = func.sum(case((UserAnswer.is_correct, 1), else_=0))
    g_rows = db.execute(
        select(GrammarPattern.id, GrammarPattern.pattern, GrammarPattern.reading, GrammarPattern.meaning_id,
               func.count(UserAnswer.id), g_correct)
        .join(question_grammar, question_grammar.c.grammar_id == GrammarPattern.id)
        .join(UserAnswer, UserAnswer.question_id == question_grammar.c.question_id)
        .where(UserAnswer.user_id == user.id)
        .group_by(GrammarPattern.id)
        .having(func.count(UserAnswer.id) >= MIN_GRAMMAR_ATTEMPTS)
        .order_by((g_correct * 1.0 / func.count(UserAnswer.id)).asc(), func.count(UserAnswer.id).desc())
        .limit(5)
    ).all()
    weakest = [
        WeakGrammar(grammar_id=str(r[0]), pattern=r[1], reading=r[2], meaning_id=r[3], attempts=r[4],
                    correct=int(r[5] or 0), accuracy_pct=_pct(int(r[5] or 0), r[4]) or 0.0)
        for r in g_rows
    ]

    # Aktivitas terbaru
    recent_rows = db.execute(
        select(UserAnswer.answered_at, Question.code, Question.category, Question.stem_ja, UserAnswer.is_correct, UserAnswer.mode)
        .join(Question, Question.id == UserAnswer.question_id)
        .where(UserAnswer.user_id == user.id).order_by(UserAnswer.answered_at.desc()).limit(6)
    ).all()
    recent = [RecentActivity(answered_at=r[0], question_code=r[1], category=r[2], stem_excerpt=_excerpt(r[3]),
                             is_correct=r[4], mode=r[5].value) for r in recent_rows]

    # Rekomendasi: soal yang terkait grammar lemah, prioritas yang terakhir dijawab salah / belum dijawab
    weak_targets = [w for w in weakest if w.accuracy_pct < WEAK_ACCURACY_THRESHOLD]
    items: list[RecommendedQuestion] = []
    if weak_targets:
        weak_ids = [uuid.UUID(w.grammar_id) for w in weak_targets]
        name_by_id = {uuid.UUID(w.grammar_id): (w.pattern, w.accuracy_pct, w.attempts) for w in weak_targets}
        last_correct = (
            select(UserAnswer.is_correct).where(UserAnswer.user_id == user.id, UserAnswer.question_id == Question.id)
            .order_by(UserAnswer.answered_at.desc()).limit(1).scalar_subquery()
        )
        rec_rows = db.execute(
            select(Question.id, Question.code, Question.category, Question.stem_ja, Question.difficulty,
                   question_grammar.c.grammar_id, last_correct.label("last_correct"))
            .join(question_grammar, question_grammar.c.question_id == Question.id)
            .where(vis, question_grammar.c.grammar_id.in_(weak_ids))
            .order_by(func.coalesce(last_correct, False).asc(), Question.difficulty.asc())
            .limit(40)
        ).all()
        rec_rows = sorted(rec_rows, key=lambda r: (bool(r[6]), name_by_id[r[5]][1]))
        seen: set = set()
        for r in rec_rows:
            if r[0] in seen:
                continue
            seen.add(r[0])
            pat, acc, att = name_by_id[r[5]]
            items.append(RecommendedQuestion(
                question_id=str(r[0]), code=r[1], category=r[2], stem_excerpt=_excerpt(r[3]), difficulty=r[4],
                reason=f"Akurasi {pat} kamu {acc:.0f}% dari {att} percobaan",
            ))
            if len(items) >= 4:
                break
    recommendations = Recommendations(
        status="ok" if items else "insufficient_data", min_attempts_required=MIN_GRAMMAR_ATTEMPTS, items=items
    )

    # Jadwal 7 hari ke depan
    sched_rows = db.execute(
        select(StudyPlanItem).join(StudyPlan, StudyPlan.id == StudyPlanItem.plan_id)
        .where(StudyPlan.user_id == user.id, StudyPlan.is_active.is_(True),
               StudyPlanItem.scheduled_for.between(today, today + timedelta(days=7)))
        .order_by(StudyPlanItem.scheduled_for, StudyPlanItem.title).limit(6)
    ).scalars().all()
    schedule = [ScheduleItem(id=str(i.id), scheduled_for=i.scheduled_for, kind=i.kind, title=i.title,
                             target_count=i.target_count, completed=i.completed_at is not None) for i in sched_rows]

    return DashboardSummary(
        display_name=user.display_name, is_demo=user.is_demo, timezone=tzname, generated_at=now,
        totals=Totals(questions_available=available, questions_completed=completed, total_answers=total_answers,
                      correct_answers=int(correct_answers), accuracy_pct=_pct(int(correct_answers), total_answers),
                      progress_pct=_pct(min(completed, available), available) or 0.0),
        streak=Streak(current_days=current, longest_days=longest, studied_today=studied_today),
        daily_target=DailyTarget(target=target, answered_today=answered_today,
                                 pct=min(100.0, round(answered_today * 100.0 / target, 1))),
        weekly_activity=weekly, category_performance=categories, weakest_grammar=weakest,
        recent_activity=recent, recommendations=recommendations, upcoming_schedule=schedule,
    )


