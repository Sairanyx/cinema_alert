"""Invented sample data for `cinema-alert-web --demo`. Makes no calls to Finnkino."""

from __future__ import annotations

import datetime as dt
import random

from cinema_alert.api import FinnkinoAPI, Showtime

CINEMAS = [("1", "Sample Cinema Helsinki"), ("2", "Sample Cinema Turku")]

# screen -> (format, film, start times)
PROGRAMME = {
    "IMAX": ("IMAX", "The Last Reindeer", ["14:15", "18:15", "21:00"]),
    "LUXE 3": ("LUXE", "Midnight in Tampere", ["17:30", "20:15"]),
    "Sali 2": ("2D", "Sauna Wars", ["12:00", "15:30", "19:00"]),
}
ROWS, SEATS = 10, 22


class DemoAPI(FinnkinoAPI):
    """Same methods as the real client, filled from the tables above."""

    def get(self, path: str, **params):
        raise RuntimeError("Demo mode never calls Finnkino.")

    def _fetch_token(self) -> str:
        raise RuntimeError("Demo mode never calls Finnkino.")

    def sites(self) -> list[tuple[str, str]]:
        return list(CINEMAS)

    def showtimes(self, site_id: str, date: dt.date) -> list[Showtime]:
        # Like the real thing, only about a week is on sale.
        if not 0 <= (date - dt.date.today()).days < 8:
            return []
        shows = []
        for n, (screen, (fmt, film, times)) in enumerate(PROGRAMME.items(), 1):
            for t in times:
                shows.append(Showtime(
                    id=f"demo-{site_id}-{n}-{date:%Y%m%d}-{t.replace(':', '')}",
                    starts_at=dt.datetime.combine(date, dt.time.fromisoformat(t)),
                    business_date=date.isoformat(),
                    film_id=f"film-{n}", film_title=film,
                    site_id=site_id, site_name=dict(CINEMAS).get(site_id, ""),
                    screen_id=f"{site_id}-{n}", screen_name=screen,
                    attributes=[fmt]))
        return sorted(shows, key=lambda s: s.starts_at)

    def seat_map(self, showtime_id: str) -> dict:
        rng = random.Random(showtime_id)     # same show, same seats
        rows = [{
            "label": str(r),
            "row_no": ROWS + 1 - r,
            "seats": [{
                "id": f"{r}_{c}", "label": str(c), "row": str(r),
                "column": c + (c > 5) + (c > 17),      # two aisles
                "type": "Wheelchair" if r == ROWS and c <= 2 else "Normal",
                "free": rng.random() < 0.2,
            } for c in range(1, SEATS + 1)],
        } for r in range(1, ROWS + 1)]
        free = sum(s["free"] for row in rows for s in row["seats"])
        return {"areas": [{"name": "Sample room", "columns": SEATS + 2,
                           "rows": rows}],
                "total": ROWS * SEATS, "free": free}
