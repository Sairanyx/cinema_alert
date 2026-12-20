import datetime as dt

from cinema_alert.api import Showtime, adjacent_groups
from cinema_alert.seatwatch import SeatWatch
from cinema_alert.watch import Watch, weekend_dates


def seat(column, row=1):
    return {"label": f"{row}-{column}", "row": str(row), "row_no": row,
            "column": column, "area": "IMAX"}


def show(**changes):
    values = dict(id="1", starts_at=dt.datetime(2026, 8, 1, 18, 15),
                  business_date="2026-08-01", film_id="f", film_title="Sample Film",
                  site_id="1", site_name="Sample", screen_id="1", screen_name="IMAX")
    return Showtime(**{**values, **changes})


def test_adjacent_seats_stop_at_gaps_and_rows():
    groups = adjacent_groups([seat(1), seat(2), seat(4), seat(5, row=2)], 2)
    assert [[s["label"] for s in g] for g in groups] == [["1-1", "1-2"]]


def test_watch_filters():
    w = Watch.from_dict({"name": "n", "cinema": "c", "screen_contains": "imax",
                         "weekdays": ["sat"], "latest_start": "19:00"})
    assert w.matches(show(), None)
    assert not w.matches(show(screen_name="Sali 2"), None)
    assert not w.matches(show(starts_at=dt.datetime(2026, 8, 1, 20, 0)), None)
    assert not w.matches(show(starts_at=dt.datetime(2026, 8, 2, 18, 0)), None)


def test_next_weekend():
    days = weekend_dates("next", dt.date(2026, 7, 28))
    assert sorted(days)[0] == dt.date(2026, 8, 7)
    assert len(days) == 3


def test_seats_together_and_preferred_rows():
    w = SeatWatch.from_dict({"name": "n", "cinema": "c", "seats_needed": 2,
                             "preferred_seats": {"rows": ["2"]}})
    free = [seat(1), seat(2), seat(7, row=2), seat(8, row=2)]
    assert w.find_options(free) == ["2-7+2-8"]
