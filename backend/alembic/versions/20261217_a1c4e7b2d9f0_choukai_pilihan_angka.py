"""Choukai: label pilihan jawaban di Question Bank memakai angka 1-4 (seperti lembar jawaban JLPT), bukan A-D

Hanya teks label pada soal yang berasal dari materi Choukai (questions.choukai_question_id terisi). Posisi dan kunci
(question_options.position / is_correct) tidak berubah, jadi jawaban latihan yang sudah tersimpan tetap sah.

Revision ID: a1c4e7b2d9f0
Revises: cf908945b4a1
Create Date: 2026-12-17
"""
from typing import Sequence, Union

from alembic import op

revision: str = 'a1c4e7b2d9f0'
down_revision: Union[str, Sequence[str], None] = 'cf908945b4a1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

_PAIRS = list(zip("ABCDEF", "123456", strict=True))


def _relabel(src: str, dst: str) -> None:
    op.execute(f"""
        UPDATE question_options o SET text_ja = '{dst}'
        FROM questions q
        WHERE o.question_id = q.id AND q.choukai_question_id IS NOT NULL AND o.text_ja = '{src}'
    """)


_N1_2015_WITH_OPTIONS = """[{"mondai": 1, "question_count": 6, "option_count": 4},
    {"mondai": 2, "question_count": 7, "option_count": 4}, {"mondai": 3, "question_count": 6, "option_count": 4},
    {"mondai": 4, "question_count": 14, "option_count": 3}, {"mondai": 5, "question_count": 3, "option_count": 4}]"""
_N1_2015 = """[{"mondai": 1, "question_count": 6}, {"mondai": 2, "question_count": 7},
    {"mondai": 3, "question_count": 6}, {"mondai": 4, "question_count": 14}, {"mondai": 5, "question_count": 3}]"""


def upgrade() -> None:
    for letter, digit in _PAIRS:
        _relabel(letter, digit)
    # Template sistem: Mondai 4 (即時応答) hanya punya pilihan 1–3. Berlaku untuk deteksi berikutnya.
    op.execute(f"UPDATE choukai_templates SET sections = '{_N1_2015_WITH_OPTIONS}'::jsonb "
               "WHERE code = 'jlpt-n1-listening-2015' AND owner_id IS NULL")


def downgrade() -> None:
    op.execute(f"UPDATE choukai_templates SET sections = '{_N1_2015}'::jsonb "
               "WHERE code = 'jlpt-n1-listening-2015' AND owner_id IS NULL")
    for letter, digit in _PAIRS:
        _relabel(digit, letter)
