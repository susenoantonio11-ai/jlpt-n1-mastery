"""Phase 6: analitik dari data jawaban. Semua angka dihitung langsung dari user_answers,
learning_progress, dan exam_sessions. Insight hanya dibuat bila jumlah data memenuhi ambang."""
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from app.models import ExamSession, GrammarPattern, LearningProgress, Question, User, UserAnswer, question_grammar
from app.models.enums import Category, ExamStatus, LearningItemType, PracticeMode
from app.schemas.analytics import (
    AnalyticsOut, CategoryStat, DayPoint, DifficultyStat, GrammarMastery, Insight, MockPoint, SrsStats, WeakQuestion,
)
from app.services.dashboard_service import _excerpt, _pct, visible_questions_clause

MIN_ANSWERS_INSIGHT = 30  # total jawaban minimal sebelum insight apa pun dibuat
MIN_CATEGORY_ANSWERS = 10
MIN_GRAMMAR_ATTEMPTS = 3
MATURE_INTERVAL_DAYS = 21  # konvensi Anki untuk kartu "mature"


def _week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())


def build_analytics(db: Session, user: User, range_days: int) -> AnalyticsOut:
    tzname = user.settings.timezone if user.settings else "Asia/Jakarta"
    tz = ZoneInfo(tzname)
    now = datetime.now(UTC)
    today = now.astimezone(tz).date()
    start = today - timedelta(days=range_days - 1)
    since = datetime.combine(start, datetime.min.time(), tz).astimezone(UTC)
    local_day = func.date(func.timezone(tzname, UserAnswer.answered_at))
    correct_sum = func.coalesce(func.sum(case((UserAnswer.is_correct, 1), else_=0)), 0)
    in_range = (UserAnswer.user_id == user.id, UserAnswer.answered_at >= since)

    # Seri harian dan mingguan
    rows = db.execute(select(local_day.label("d"), func.count(), correct_sum).where(*in_range).group_by("d")).all()
    per_day = {r[0]: (r[1], int(r[2])) for r in rows}
    daily = []
    for i in range(range_days):
        d = start + timedelta(days=i)
        a, c = per_day.get(d, (0, 0))
        daily.append(DayPoint(date=d, answered=a, correct=c, accuracy_pct=_pct(c, a)))
    weeks: dict[date, list[int]] = {}
    for p in daily:
        w = weeks.setdefault(_week_start(p.date), [0, 0])
        w[0] += p.answered
        w[1] += p.correct
    weekly = [DayPoint(date=k, answered=v[0], correct=v[1], accuracy_pct=_pct(v[1], v[0])) for k, v in sorted(weeks.items())]
    total_a = sum(p.answered for p in daily)
    total_c = sum(p.correct for p in daily)

    # Per kategori dan kesulitan (dalam rentang)
    vis = visible_questions_clause(user.id)
    avail = dict(db.execute(select(Question.category, func.count()).where(vis).group_by(Question.category)).all())
    cat_rows = db.execute(
        select(Question.category, func.count(UserAnswer.id), correct_sum, func.avg(UserAnswer.time_spent_ms))
        .join(Question, Question.id == UserAnswer.question_id).where(*in_range).group_by(Question.category)
    ).all()
    cat = {r[0]: r for r in cat_rows}
    categories = []
    for c in Category:
        r = cat.get(c)
        a, k = (r[1], int(r[2])) if r else (0, 0)
        avg = round(float(r[3]) / 1000, 1) if r and r[3] is not None else None
        categories.append(CategoryStat(category=c, available=avail.get(c, 0), answered=a, correct=k,
                                       accuracy_pct=_pct(k, a), avg_time_s=avg))
    diff_rows = db.execute(
        select(Question.difficulty, func.count(UserAnswer.id), correct_sum)
        .join(Question, Question.id == UserAnswer.question_id).where(*in_range).group_by(Question.difficulty)
    ).all()
    dmap = {r[0]: (r[1], int(r[2])) for r in diff_rows}
    difficulties = [DifficultyStat(difficulty=d, answered=dmap.get(d, (0, 0))[0], correct=dmap.get(d, (0, 0))[1],
                                   accuracy_pct=_pct(dmap.get(d, (0, 0))[1], dmap.get(d, (0, 0))[0])) for d in range(1, 6)]

    # Penguasaan grammar (sepanjang waktu, minimal 3 percobaan)
    g_rows = db.execute(
        select(GrammarPattern.id, GrammarPattern.pattern, GrammarPattern.meaning_id, func.count(UserAnswer.id), correct_sum)
        .join(question_grammar, question_grammar.c.grammar_id == GrammarPattern.id)
        .join(UserAnswer, UserAnswer.question_id == question_grammar.c.question_id)
        .where(UserAnswer.user_id == user.id).group_by(GrammarPattern.id)
        .having(func.count(UserAnswer.id) >= MIN_GRAMMAR_ATTEMPTS)
    ).all()
    grammar = sorted(
        (GrammarMastery(grammar_id=str(r[0]), pattern=r[1], meaning_id=r[2], attempts=r[3], correct=int(r[4]),
                        accuracy_pct=_pct(int(r[4]), r[3]) or 0.0) for r in g_rows),
        key=lambda g: (g.accuracy_pct, -g.attempts),
    )[:20]

    # Soal paling sering salah (minimal 2 percobaan, ada salahnya)
    wrong = func.sum(case((UserAnswer.is_correct, 0), else_=1))
    wq_rows = db.execute(
        select(Question.id, Question.code, Question.category, Question.stem_ja, func.count(UserAnswer.id), correct_sum,
               func.max(UserAnswer.answered_at))
        .join(Question, Question.id == UserAnswer.question_id)
        .where(UserAnswer.user_id == user.id, Question.deleted_at.is_(None))
        .group_by(Question.id).having(func.count(UserAnswer.id) >= 2, wrong > 0)
        .order_by((correct_sum * 1.0 / func.count(UserAnswer.id)).asc(), func.count(UserAnswer.id).desc()).limit(10)
    ).all()
    weak_questions = [WeakQuestion(question_id=str(r[0]), code=r[1], category=r[2], stem_excerpt=_excerpt(r[3], 60),
                                   attempts=r[4], correct=int(r[5]), last_answered_at=r[6]) for r in wq_rows]

    # SRS
    lp = (LearningProgress.user_id == user.id, LearningProgress.item_type == LearningItemType.QUESTION)
    tracked, new, mature, due_now = db.execute(
        select(func.count(),
               func.coalesce(func.sum(case((LearningProgress.repetitions == 0, 1), else_=0)), 0),
               func.coalesce(func.sum(case((LearningProgress.interval_days >= MATURE_INTERVAL_DAYS, 1), else_=0)), 0),
               func.coalesce(func.sum(case((LearningProgress.due_at <= now, 1), else_=0)), 0))
        .where(*lp)
    ).one()
    due_day = func.date(func.timezone(tzname, LearningProgress.due_at))
    f_rows = dict(db.execute(
        select(due_day, func.count()).where(*lp, LearningProgress.due_at > now,
                                            LearningProgress.due_at < now + timedelta(days=15)).group_by(due_day)
    ).all())
    forecast = [DayPoint(date=today + timedelta(days=i), answered=f_rows.get(today + timedelta(days=i), 0)
                         + (int(due_now) if i == 0 else 0), correct=0, accuracy_pct=None) for i in range(14)]
    srs = SrsStats(tracked=tracked, new=int(new), young=tracked - int(new) - int(mature), mature=int(mature),
                   due_now=int(due_now), forecast=forecast)

    # Riwayat mock
    m_rows = db.execute(
        select(ExamSession).where(ExamSession.user_id == user.id, ExamSession.mode == PracticeMode.MOCK,
                                  ExamSession.status.in_([ExamStatus.SUBMITTED, ExamStatus.EXPIRED]))
        .order_by(ExamSession.submitted_at.asc()).limit(30)
    ).scalars().all()
    mocks = [MockPoint(session_id=str(m.id), submitted_at=m.submitted_at or m.started_at,
                       title=(m.config or {}).get("title", "Mock"), total=m.total_questions, correct=m.correct_count or 0,
                       sections=[x for x in (m.estimated_result or {}).get("sections", []) if x.get("tested", True)]) for m in m_rows]

    insights = _insights(total_a, categories, grammar, daily, srs)
    return AnalyticsOut(
        range_days=range_days, timezone=tzname, total_answered=total_a, total_correct=total_c,
        accuracy_pct=_pct(total_c, total_a), active_days=sum(1 for p in daily if p.answered),
        daily=daily, weekly=weekly, categories=categories, difficulties=difficulties, grammar=grammar,
        weak_questions=weak_questions, srs=srs, mocks=mocks, insights=insights,
        insights_status="ok" if total_a >= MIN_ANSWERS_INSIGHT else "insufficient_data",
        min_answers_for_insights=MIN_ANSWERS_INSIGHT,
    )


def _insights(total: int, cats: list[CategoryStat], grammar: list[GrammarMastery], daily: list[DayPoint],
              srs: SrsStats) -> list[Insight]:
    if total < MIN_ANSWERS_INSIGHT:
        return []
    out: list[Insight] = []
    rated = [c for c in cats if c.answered >= MIN_CATEGORY_ANSWERS and c.accuracy_pct is not None]
    if len(rated) >= 2:
        worst = min(rated, key=lambda c: c.accuracy_pct)
        best = max(rated, key=lambda c: c.accuracy_pct)
        if best.accuracy_pct - worst.accuracy_pct >= 10:
            out.append(Insight(kind="category", text=f"Prioritaskan kategori {worst.category.value}.",
                               evidence=f"Akurasi {worst.accuracy_pct:.0f}% dari {worst.answered} jawaban, "
                                        f"sedangkan {best.category.value} {best.accuracy_pct:.0f}%."))
    weak_g = [g for g in grammar if g.accuracy_pct < 60][:3]
    if weak_g:
        out.append(Insight(kind="grammar", text="Ulangi pola grammar: " + ", ".join(g.pattern for g in weak_g) + ".",
                           evidence="; ".join(f"{g.pattern} {g.accuracy_pct:.0f}% dari {g.attempts} percobaan" for g in weak_g)))
    last7, prev7 = daily[-7:], daily[-14:-7]
    a1, c1 = sum(p.answered for p in last7), sum(p.correct for p in last7)
    a0, c0 = sum(p.answered for p in prev7), sum(p.correct for p in prev7)
    if len(prev7) == 7 and a1 >= 20 and a0 >= 20:
        d = c1 * 100 / a1 - c0 * 100 / a0
        if abs(d) >= 5:
            out.append(Insight(kind="trend", text=("Akurasi naik" if d > 0 else "Akurasi turun") + f" {abs(d):.0f} poin minggu ini.",
                               evidence=f"7 hari terakhir {c1}/{a1}, 7 hari sebelumnya {c0}/{a0}."))
    if srs.due_now >= 10:
        out.append(Insight(kind="srs", text=f"Ada {srs.due_now} soal jatuh tempo review.",
                           evidence="Menunda review SM-2 membuat interval berikutnya kurang efektif."))
    return out
