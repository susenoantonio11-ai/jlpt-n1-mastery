"""Logika streak belajar (pure function, mudah diuji)."""
from collections.abc import Iterable
from datetime import date, timedelta


def compute_streak(study_days: Iterable[date], today: date) -> tuple[int, int, bool]:
    """Return (current, longest, studied_today).

    Streak berjalan tetap dihitung bila user belum belajar hari ini tetapi belajar kemarin
    (hari ini belum berakhir). Streak putus bila hari kemarin dan hari ini kosong.
    """
    days = sorted(set(d for d in study_days if d <= today))
    if not days:
        return 0, 0, False

    longest = run = 1
    for prev, cur in zip(days, days[1:], strict=False):
        run = run + 1 if cur - prev == timedelta(days=1) else 1
        longest = max(longest, run)

    day_set = set(days)
    studied_today = today in day_set
    anchor = today if studied_today else today - timedelta(days=1)
    current = 0
    while anchor in day_set:
        current += 1
        anchor -= timedelta(days=1)
    return current, longest, studied_today
