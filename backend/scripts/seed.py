"""Seed data pengembangan.

Usage:
  python -m scripts.seed            # isi konten contoh + akun demo (idempoten)
  python -m scripts.seed --reset    # hapus akun demo + konten seed lalu isi ulang
  python -m scripts.seed --content-only   # hanya grammar + soal contoh sistem (aman untuk production)

Akun demo memakai is_demo=True sehingga UI menampilkan label "data sintetis".
Password demo dibaca dari SEED_DEMO_PASSWORD (default hanya untuk development).
"""
import argparse
import os
import random
import sys
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.session import SessionLocal
from app.models import (
    GrammarPattern, GrammarRelation, Question, QuestionOption, StudyPlan, StudyPlanItem, User, UserAnswer,
    UserSettings,
)
from app.models.enums import (
    AnswerOrigin, Category, ContentOrigin, GrammarRelationType, PlanItemKind, PracticeMode, SourceType,
    VerificationStatus,
)
from app.seed.kanji_seed import seed_kanji
from app.seed.vocab_seed import seed_vocab
from app.seed.sample_content import CATEGORIES, GRAMMAR, QUESTIONS, RELATIONS, STUDY_ITEMS

DEMO_EMAIL = "demo@example.com"
TZ = "Asia/Jakarta"


def seed_content(db) -> dict[str, GrammarPattern]:
    from app.models.enums import GrammarLevelSource
    from app.services.grammar_norm import normalize
    from app.services.romaji import to_romaji
    by_norm = {g.normalized: g for g in db.scalars(select(GrammarPattern).where(GrammarPattern.owner_id.is_(None)))}
    by_pattern: dict[str, GrammarPattern] = {}
    for g in GRAMMAR:
        data = {**g, "category": g.get("category") or CATEGORIES.get(g["pattern"])}
        gp = by_norm.get(normalize(g["pattern"]))
        if gp is None:
            gp = GrammarPattern(**data, owner_id=None, normalized=normalize(g["pattern"]), romaji=to_romaji(g["reading"]),
                                level_source=GrammarLevelSource.SEED, origin=ContentOrigin.USER,
                                verification_status=VerificationStatus.NEEDS_REVIEW,
                                field_origin={k: "user" for k in data if k not in ("jlpt_level",)})
            db.add(gp)
        else:
            # Lengkapi kolom baru pada pola contoh lama tanpa menimpa isi yang sudah ada
            gp.romaji = gp.romaji or to_romaji(gp.reading)
            gp.category = gp.category or data["category"]
        by_pattern[g["pattern"]] = gp
    db.flush()
    existing_rel = {(r.from_grammar_id, r.to_grammar_id, r.relation_type) for r in db.scalars(select(GrammarRelation))}
    for a, b, t, note in RELATIONS:
        key = (by_pattern[a].id, by_pattern[b].id, GrammarRelationType(t))
        if key not in existing_rel:
            db.add(GrammarRelation(from_grammar_id=key[0], to_grammar_id=key[1], relation_type=key[2], note_id=note))

    existing_q = set(db.scalars(select(Question.stem_ja).where(Question.source_type == SourceType.SEED)))
    for q in QUESTIONS:
        if q["stem_ja"] in existing_q:
            continue
        question = Question(
            owner_id=None, category=Category(q["category"]), question_type=q["question_type"],
            prompt_ja=q.get("prompt_ja"), stem_ja=q["stem_ja"], target_text=q.get("target_text"),
            passage_ja=q.get("passage_ja"), difficulty=q["difficulty"], source_type=SourceType.SEED,
            answer_origin=AnswerOrigin.USER_VERIFIED, verification_status=VerificationStatus.NEEDS_REVIEW,
        )
        question.options = [QuestionOption(position=i + 1, text_ja=t, is_correct=(i + 1 == q["correct"]))
                            for i, t in enumerate(q["options"])]
        question.grammar_patterns = [by_pattern[p] for p in q["grammar"]]
        db.add(question)
    db.flush()
    return by_pattern


def seed_demo_user(db, password: str) -> User:
    user = User(email=DEMO_EMAIL, password_hash=hash_password(password), display_name="Demo Learner", is_demo=True)
    user.settings = UserSettings(timezone=TZ, daily_question_target=20)
    db.add(user)
    db.flush()

    # Riwayat jawaban SINTETIS, deterministik (seed=42)
    rng = random.Random(42)
    tz = ZoneInfo(TZ)
    today = datetime.now(UTC).astimezone(tz).date()
    questions = db.scalars(select(Question).where(Question.source_type == SourceType.SEED)).all()
    weak = {"～とはいえ": 0.3, "～といえども": 0.4, "～ものの": 0.5, "～なり": 0.55}
    study_days = [today - timedelta(days=d) for d in range(0, 9)] + \
                 [today - timedelta(days=d) for d in (11, 12, 13, 15, 16, 17, 18, 20)]
    for day in study_days:
        n = rng.randint(6, 18) if day != today else 8
        for _ in range(n):
            q = rng.choice(questions)
            p = 0.8 if q.category == Category.KANJI else 0.72
            for g in q.grammar_patterns:
                p = min(p, weak.get(g.pattern, p))
            correct = rng.random() < p
            opt = next(o for o in q.options if o.is_correct) if correct else rng.choice([o for o in q.options if not o.is_correct])
            local_dt = datetime.combine(day, time(rng.randint(6, 21), rng.randint(0, 59)), tzinfo=tz)
            if local_dt > datetime.now(tz):
                local_dt = datetime.now(tz) - timedelta(minutes=rng.randint(1, 60))
            db.add(UserAnswer(user_id=user.id, question_id=q.id, selected_option_id=opt.id, is_correct=correct,
                              time_spent_ms=rng.randint(15_000, 95_000), answered_at=local_dt.astimezone(UTC),
                              mode=rng.choice([PracticeMode.LEARNING, PracticeMode.LEARNING, PracticeMode.RANDOM])))

    plan = StudyPlan(user_id=user.id, title="Rencana belajar contoh", starts_on=today,
                     weekly_schedule={"mon": ["grammar"], "wed": ["vocabulary"], "sat": ["mock_exam"]})
    db.add(plan)
    db.flush()
    for offset, kind, title, target in STUDY_ITEMS:
        db.add(StudyPlanItem(plan_id=plan.id, scheduled_for=today + timedelta(days=offset),
                             kind=PlanItemKind(kind), title=title, target_count=target))
    return user


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reset", action="store_true")
    parser.add_argument("--content-only", action="store_true")
    args = parser.parse_args()
    settings = get_settings()
    if args.content_only:
        # Konten contoh sistem (orisinal, status needs_review) tanpa akun demo. Idempoten.
        with SessionLocal() as db:
            seed_content(db)
            db.commit()
            v = seed_vocab(db)
            db.commit()
            k = seed_kanji(db)
            db.commit()
            n = len(db.scalars(select(Question.id).where(Question.source_type == SourceType.SEED)).all())
        print(f"Konten contoh siap: {n} soal, kosakata JLPT {v}, kanji {k}")
        return 0
    if settings.environment == "production":
        print("Seed demo tidak boleh dijalankan di production.", file=sys.stderr)
        return 1
    password = os.environ.get("SEED_DEMO_PASSWORD", "DemoPass123!")

    with SessionLocal() as db:
        if args.reset:
            db.execute(delete(User).where(User.email == DEMO_EMAIL))
            db.execute(delete(Question).where(Question.source_type == SourceType.SEED))
            db.commit()
        seed_content(db)
        seed_vocab(db)
        seed_kanji(db)
        if db.scalar(select(User).where(User.email == DEMO_EMAIL)) is None:
            seed_demo_user(db, password)
            print(f"Akun demo dibuat: {DEMO_EMAIL}")
        else:
            print("Akun demo sudah ada (pakai --reset untuk mengisi ulang).")
        db.commit()
        print(f"Soal seed: {len(db.scalars(select(Question.id).where(Question.source_type == SourceType.SEED)).all())}, "
              f"grammar: {len(db.scalars(select(GrammarPattern.id)).all())}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
