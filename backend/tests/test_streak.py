from datetime import date, timedelta

from app.services.streak import compute_streak

T = date(2026, 12, 11)


def d(n):
    return T - timedelta(days=n)


def test_empty():
    assert compute_streak([], T) == (0, 0, False)


def test_studied_today_consecutive():
    assert compute_streak([d(0), d(1), d(2)], T) == (3, 3, True)


def test_not_yet_today_keeps_streak_from_yesterday():
    assert compute_streak([d(1), d(2)], T) == (2, 2, False)


def test_broken_streak():
    assert compute_streak([d(2), d(3), d(4), d(5)], T) == (0, 4, False)


def test_duplicates_and_future_ignored():
    assert compute_streak([d(0), d(0), d(1), T + timedelta(days=1)], T) == (2, 2, True)


def test_longest_from_past_run():
    days = [d(0)] + [d(i) for i in range(5, 12)]
    assert compute_streak(days, T) == (1, 7, True)
