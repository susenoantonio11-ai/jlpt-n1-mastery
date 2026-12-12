from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from app.models import GrammarPattern, Question, QuestionOption, User, UserAnswer
from app.models.enums import (
    AnswerOrigin, Category, ContentOrigin, PracticeMode, SourceType, VerificationStatus,
)
from tests.conftest import register


def _make_question(db, owner_id=None, grammar=None, category=Category.GRAMMAR, stem="テスト（　）文"):
    q = Question(owner_id=owner_id, category=category, stem_ja=stem, difficulty=3, source_type=SourceType.MANUAL,
                 answer_origin=AnswerOrigin.USER_VERIFIED, verification_status=VerificationStatus.VERIFIED)
    q.options = [QuestionOption(position=i, text_ja=f"opt{i}", is_correct=(i == 1)) for i in range(1, 5)]
    if grammar:
        q.grammar_patterns = [grammar]
    db.add(q)
    db.flush()
    return q


def _grammar(db, pattern="～とはいえ"):
    g = GrammarPattern(pattern=pattern, reading="とはいえ", meaning_id="meskipun", formation="普通形+とはいえ",
                       jlpt_level=1, origin=ContentOrigin.USER)
    db.add(g)
    db.flush()
    return g


def test_empty_dashboard_for_new_user(client):
    register(client)
    d = client.get("/api/v1/dashboard/summary").json()
    assert d["totals"]["total_answers"] == 0
    assert d["totals"]["accuracy_pct"] is None
    assert d["streak"] == {"current_days": 0, "longest_days": 0, "studied_today": False}
    assert d["recommendations"]["status"] == "insufficient_data"
    assert d["weakest_grammar"] == []
    assert len(d["weekly_activity"]) == 7
    assert len(d["category_performance"]) == 5


def test_question_visibility_excludes_other_users(client, db):
    register(client)
    other = User(email="other@example.com", password_hash="x", display_name="O")
    db.add(other)
    db.flush()
    _make_question(db, owner_id=None)          # soal sistem: terlihat
    _make_question(db, owner_id=other.id)      # milik user lain: tidak terlihat
    db.commit()
    d = client.get("/api/v1/dashboard/summary").json()
    assert d["totals"]["questions_available"] == 1


def test_weak_grammar_requires_min_attempts_and_drives_recommendations(client, db):
    register(client)
    user = db.scalar(select(User))
    g = _grammar(db)
    q = _make_question(db, grammar=g)
    wrong = next(o for o in q.options if not o.is_correct)
    now = datetime.now(UTC)
    # 2 percobaan saja: belum cukup data
    for i in range(2):
        db.add(UserAnswer(user_id=user.id, question_id=q.id, selected_option_id=wrong.id, is_correct=False,
                          mode=PracticeMode.LEARNING, answered_at=now - timedelta(minutes=i)))
    db.commit()
    d = client.get("/api/v1/dashboard/summary").json()
    assert d["weakest_grammar"] == []
    assert d["recommendations"]["status"] == "insufficient_data"

    db.add(UserAnswer(user_id=user.id, question_id=q.id, selected_option_id=wrong.id, is_correct=False,
                      mode=PracticeMode.LEARNING, answered_at=now))
    db.commit()
    d = client.get("/api/v1/dashboard/summary").json()
    assert d["weakest_grammar"][0]["pattern"] == "～とはいえ"
    assert d["weakest_grammar"][0]["attempts"] == 3
    assert d["weakest_grammar"][0]["accuracy_pct"] == 0.0
    assert d["recommendations"]["status"] == "ok"
    assert "3 percobaan" in d["recommendations"]["items"][0]["reason"]


def test_accuracy_and_category_breakdown(client, db):
    register(client)
    user = db.scalar(select(User))
    qk = _make_question(db, category=Category.KANJI, stem="漢字")
    qg = _make_question(db, category=Category.GRAMMAR)
    for q, correct in [(qk, True), (qk, True), (qg, False), (qg, True)]:
        db.add(UserAnswer(user_id=user.id, question_id=q.id, is_correct=correct, mode=PracticeMode.LEARNING))
    db.commit()
    d = client.get("/api/v1/dashboard/summary").json()
    assert d["totals"]["accuracy_pct"] == 75.0
    assert d["totals"]["questions_completed"] == 2
    cats = {c["category"]: c for c in d["category_performance"]}
    assert cats["kanji"]["accuracy_pct"] == 100.0
    assert cats["grammar"]["accuracy_pct"] == 50.0
    assert cats["listening"]["accuracy_pct"] is None
    assert d["streak"]["studied_today"] is True
