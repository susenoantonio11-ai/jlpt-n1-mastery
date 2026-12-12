import pytest
from sqlalchemy.exc import IntegrityError

from app.models import Question, QuestionOption
from app.models.enums import Category, SourceType


def test_question_code_generated_and_unique(db):
    a = Question(category=Category.KANJI, stem_ja="一", source_type=SourceType.MANUAL)
    b = Question(category=Category.KANJI, stem_ja="二", source_type=SourceType.MANUAL)
    db.add_all([a, b])
    db.commit()
    assert a.code.startswith("Q-") and a.code != b.code


def test_only_one_correct_option(db):
    q = Question(category=Category.GRAMMAR, stem_ja="文", source_type=SourceType.MANUAL)
    q.options = [QuestionOption(position=1, text_ja="a", is_correct=True),
                 QuestionOption(position=2, text_ja="b", is_correct=True)]
    db.add(q)
    with pytest.raises(IntegrityError):
        db.commit()


def test_difficulty_range(db):
    db.add(Question(category=Category.GRAMMAR, stem_ja="文", source_type=SourceType.MANUAL, difficulty=9))
    with pytest.raises(IntegrityError):
        db.commit()
