#!/usr/bin/env python3
"""
Client for Finnkino's current (Vista "ocapi") backend.

Background
----------
Finnkino used to publish an open XML API at finnkino.fi/xml/. It is GONE — every
endpoint now returns 404. The site moved to a Vista Connect backend:

    https://digital-api.finnkino.fi/WSVistaWebClient/ocapi/v1

That API needs a JWT. Happily, Finnkino's own frontend needs one too, and it
ships the token inline in the homepage HTML, so we can read it out and use it.
No login, no browser automation, no scraping of rendered pages.

Crucially, this backend exposes *seat-level availability as JSON*, which the old
XML API never did. See docs/api.md for how all of this was worked out.
"""

from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass, field

import requests

HOME_URL = "https://www.finnkino.fi/"
DEFAULT_API = "https://digital-api.finnkino.fi/WSVistaWebClient"
API_PREFIX = "ocapi/v1"

# Finnkino's edge blocks requests that don't look like a browser.
BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)

_TOKEN_RE = re.compile(r'"authToken"\s*:\s*"([^"]+)"')
_APIURL_RE = re.compile(r'"apiUrl"\s*:\s*"([^"]+)"')


class FinnkinoError(RuntimeError):
    """Raised when the API can't be reached or returns something unusable."""


# --------------------------------------------------------------------------
# Localised strings
# --------------------------------------------------------------------------
# Vista returns names as {"text": "IMAX", "translations": [...]} rather than a
# plain string. This flattens that to the bare text.
def text_of(value) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, dict):
        return (value.get("text") or "").strip()
    return str(value)


# --------------------------------------------------------------------------
# Client
# --------------------------------------------------------------------------
@dataclass
class Showtime:
    """One screening, with ids already resolved to human-readable names."""
    id: str
    starts_at: dt.datetime
    business_date: str
    film_id: str
    film_title: str
    site_id: str
    site_name: str
    screen_id: str
    screen_name: str          # e.g. "IMAX", "LUXE 3", "Sali 2"
    attributes: list[str] = field(default_factory=list)  # e.g. ["2D", "IMAX"]
    is_sold_out: bool = False
    seat_layout_id: str | None = None

    @property
    def url(self) -> str:
        return f"https://www.finnkino.fi/elokuvat/?showtimeId={self.id}"

    def describe(self) -> str:
        fmt = "/".join(a for a in self.attributes if a in FORMAT_TAGS) or "-"
        return (f"{self.starts_at:%a %d.%m %H:%M}  {self.film_title}  "
                f"[{self.screen_name} | {fmt}]")


# Attributes that describe presentation format (vs. language/marketing tags).
FORMAT_TAGS = {"IMAX", "LUXE", "2D", "3D", "4DX", "ScreenX", "Dolby"}


class FinnkinoAPI:
    """Thin wrapper over the ocapi endpoints we need.

    Handles token fetch + refresh transparently: if a call comes back 401 the
    token is re-fetched once and the call retried, since tokens expire.
    """

    def __init__(self, timeout: int = 25):
        self.timeout = timeout
        self.session = requests.Session()
        self.session.headers.update({
            "User-Agent": BROWSER_UA,
            "Accept": "application/json",
            "Referer": HOME_URL,
            "Origin": "https://www.finnkino.fi",
        })
        self._token: str | None = None
        self._api_base: str = DEFAULT_API

    # ---------------- auth ----------------

    def _fetch_token(self) -> str:
        """Scrape the JWT (and API base) out of the homepage HTML."""
        try:
            r = self.session.get(HOME_URL, timeout=self.timeout)
            if r.headers.get("cf-mitigated") == "challenge":
                raise FinnkinoError(
                    "Finnkino has changed its website and now blocks automated "
                    "requests, so live data isn't available. Try the sample "
                    "data instead: cinema-alert-web --demo")
            r.raise_for_status()
        except requests.RequestException as e:
            raise FinnkinoError(f"Couldn't load finnkino.fi: {e}") from e

        m = _TOKEN_RE.search(r.text)
        if not m:
            raise FinnkinoError(
                "No authToken found in the Finnkino homepage. They may have "
                "changed how the frontend gets its token — see docs/api.md."
            )
        api = _APIURL_RE.search(r.text)
        if api:
            self._api_base = api.group(1).rstrip("/")
        self._token = m.group(1)
        return self._token

    @property
    def token(self) -> str:
        return self._token or self._fetch_token()

    # ---------------- request plumbing ----------------

    def get(self, path: str, **params):
        """GET an ocapi path, refreshing the token once on 401."""
        url = f"{self._api_base}/{API_PREFIX}/{path.lstrip('/')}"

        for attempt in (1, 2):
            headers = {"Authorization": f"Bearer {self.token}"}
            try:
                r = self.session.get(url, params=params or None,
                                     headers=headers, timeout=self.timeout)
            except requests.RequestException as e:
                raise FinnkinoError(f"Request to {path} failed: {e}") from e

            if r.status_code == 401 and attempt == 1:
                self._token = None       # expired — force refresh and retry
                continue
            if r.status_code == 404:
                raise FinnkinoError(f"Endpoint not found: {path}")
            if r.status_code >= 400:
                # Vista puts the useful explanation in `detail`.
                detail = ""
                try:
                    detail = r.json().get("detail") or ""
                except Exception:
                    detail = r.text[:200]
                raise FinnkinoError(f"{path} -> HTTP {r.status_code}: {detail}")
            try:
                return r.json()
            except ValueError as e:
                raise FinnkinoError(f"{path} returned non-JSON") from e

        raise FinnkinoError(f"{path}: authentication kept failing")

    # ---------------- data ----------------

    def sites(self) -> list[tuple[str, str]]:
        """All cinemas as [(id, name), ...]."""
        data = self.get("sites")
        sites = data.get("sites", data if isinstance(data, list) else [])
        return [(s.get("id", ""), text_of(s.get("name"))) for s in sites]

    def resolve_site(self, cinema: str) -> tuple[str, str]:
        """Accept a site id or a case-insensitive name fragment."""
        cinema = str(cinema).strip()
        all_sites = self.sites()
        for sid, name in all_sites:
            if sid == cinema:
                return sid, name
        matches = [(i, n) for i, n in all_sites if cinema.lower() in n.lower()]
        if len(matches) == 1:
            return matches[0]
        if len(matches) > 1:
            opts = ", ".join(f"{n} ({i})" for i, n in matches)
            raise FinnkinoError(f"Ambiguous cinema '{cinema}'. Matches: {opts}")
        raise FinnkinoError(
            f"No cinema matches '{cinema}'. Run the `cinemas` command to list them."
        )

    def showtimes(self, site_id: str, date: dt.date) -> list[Showtime]:
        """All screenings at one cinema on one date, fully resolved.

        The response bundles a `relatedData` block mapping ids -> names, so a
        single request gives us films, screens and format attributes too.
        """
        data = self.get(
            f"showtimes/by-business-date/{date.isoformat()}",
            siteIds=site_id,          # NOTE: plural. `siteId` -> HTTP 400.
        )

        rel = data.get("relatedData") or {}
        films = {f["id"]: text_of(f.get("title")) for f in rel.get("films", [])}
        screens = {s["id"]: text_of(s.get("name")) for s in rel.get("screens", [])}
        attrs = {a["id"]: text_of(a.get("name")) for a in rel.get("attributes", [])}
        sites = {s["id"]: text_of(s.get("name")) for s in rel.get("sites", [])}

        out: list[Showtime] = []
        for s in data.get("showtimes", []):
            starts = s.get("schedule", {}).get("startsAt")
            if not starts:
                continue
            try:
                when = dt.datetime.fromisoformat(starts)
            except ValueError:
                continue

            out.append(Showtime(
                id=s.get("id", ""),
                starts_at=when,
                business_date=s.get("schedule", {}).get("businessDate", ""),
                film_id=s.get("filmId", ""),
                film_title=films.get(s.get("filmId", ""), "?"),
                site_id=s.get("siteId", ""),
                site_name=sites.get(s.get("siteId", ""), ""),
                screen_id=s.get("screenId", ""),
                screen_name=screens.get(s.get("screenId", ""), "?"),
                attributes=[attrs[a] for a in s.get("attributeIds", []) if a in attrs],
                is_sold_out=bool(s.get("isSoldOut")),
                seat_layout_id=s.get("seatLayoutId"),
            ))

        out.sort(key=lambda x: x.starts_at)
        return out

    def screens_at(self, site_id: str, date: dt.date | None = None) -> list[str]:
        """Screen names in use at a cinema (for discovery / GUI dropdowns)."""
        date = date or dt.date.today()
        for offset in range(0, 7):          # skip ahead if a day has no shows
            shows = self.showtimes(site_id, date + dt.timedelta(days=offset))
            if shows:
                return sorted({s.screen_name for s in shows if s.screen_name})
        return []

    # ---------------- seats ----------------

    def seat_availability(self, showtime_id: str) -> dict[str, str]:
        """{seatId: "Available"|"Sold"} for one screening."""
        data = self.get(f"showtimes/{showtime_id}/seat-availability")
        return {
            s["seatId"]: s.get("status", "")
            for s in data.get("seatAvailabilities", [])
            if s.get("seatId")
        }

    def seat_layout(self, showtime_id: str) -> dict[str, dict]:
        """{seatId: {row, seat, area, label, column, row_no}} — seat names.

        `column`/`row_no` are the grid coordinates, needed to work out which
        seats are physically next to each other. Rows whose label is null are
        aisles/spacers and are skipped.
        """
        data = self.get(f"showtimes/{showtime_id}/seat-layout")
        layout = data.get("seatLayout", {})
        seats: dict[str, dict] = {}
        for area in layout.get("areas", []):
            area_name = text_of(area.get("name"))
            for row in area.get("rows", []):
                row_label = row.get("label")
                if row_label is None:
                    continue
                for seat in row.get("seats", []):
                    sid = seat.get("id")
                    if not sid:
                        continue
                    r = seat.get("rowLabel") or row_label
                    n = seat.get("label") or ""
                    pos = seat.get("position") or {}
                    seats[sid] = {
                        "row": str(r),
                        "seat": str(n),
                        "area": area_name,
                        "label": f"{r}-{n}",
                        "row_no": pos.get("rowNumber"),
                        "column": pos.get("columnNumber"),
                        "type": seat.get("type") or "Normal",
                    }
        return seats

    def seat_map(self, showtime_id: str) -> dict:
        """The seating grid, ready to draw, joined with live availability.

        Returns areas -> rows -> seats, keeping the real column numbers so
        aisles show up as gaps. Rows come back screen-first (the row nearest
        the screen is listed first), which is how a seat picker is drawn.
        """
        avail = self.seat_availability(showtime_id)
        raw = self.get(f"showtimes/{showtime_id}/seat-layout")
        layout = raw.get("seatLayout", {})

        areas = []
        for area in layout.get("areas", []):
            rows = []
            for row in area.get("rows", []):
                seats = row.get("seats", [])
                if row.get("label") is None or not seats:
                    continue          # spacer/aisle row
                out_seats = []
                for s in seats:
                    sid = s.get("id")
                    pos = s.get("position") or {}
                    out_seats.append({
                        "id": sid,
                        "label": s.get("label") or "",
                        "row": s.get("rowLabel") or row.get("label"),
                        "column": pos.get("columnNumber"),
                        "type": s.get("type") or "Normal",
                        "free": avail.get(sid) == "Available",
                    })
                out_seats.sort(key=lambda x: (x["column"] is None, x["column"]))
                rows.append({
                    "label": str(row.get("label")),
                    "row_no": seats[0].get("position", {}).get("rowNumber"),
                    "seats": out_seats,
                })

            # Row *labels* are what the cinema uses, and row 1 is the front
            # row nearest the screen. Vista's internal rowNumber runs the
            # opposite way (rowNumber 1 == label "12" at the back), so sort by
            # label to draw the room the way you'd actually see it.
            def row_key(r):
                lab = str(r["label"])
                return (0, int(lab), "") if lab.isdigit() else (1, 0, lab)

            rows.sort(key=row_key)
            if rows:
                areas.append({
                    "name": text_of(area.get("name")),
                    "columns": area.get("columnCount"),
                    "rows": rows,
                })

        total = len(avail)
        return {
            "areas": areas,
            "total": total,
            "free": sum(1 for v in avail.values() if v == "Available"),
        }

    def free_seats(self, showtime_id: str,
                   include_accessible: bool = False) -> list[dict]:
        """Seats currently free, with readable labels. Joins the two calls.

        Wheelchair spaces are excluded by default — they're reserved for people
        who need them, and shouldn't be offered up as general seating.
        """
        avail = self.seat_availability(showtime_id)
        layout = self.seat_layout(showtime_id)
        free = []
        for sid, status in avail.items():
            if status != "Available":
                continue
            info = layout.get(sid, {"row": "?", "seat": "?", "area": "",
                                    "label": sid, "row_no": None,
                                    "column": None, "type": "Normal"})
            if not include_accessible and "wheelchair" in str(
                    info.get("type", "")).lower():
                continue
            free.append({"id": sid, **info})
        free.sort(key=lambda s: (s["row"], s["seat"]))
        return free


# --------------------------------------------------------------------------
# Seat adjacency
# --------------------------------------------------------------------------
def adjacent_groups(free_seats: list[dict], size: int) -> list[list[dict]]:
    """Find every run of `size` free seats sitting side by side in one row.

    Two seats are neighbours when they're in the same row and their column
    numbers differ by one. Booking 2 tickets is useless if the free seats are
    at opposite ends of the room, so this is what "2 seats together" needs.

    Returns a list of groups, each a list of `size` seats left-to-right.
    """
    if size <= 1:
        return [[s] for s in free_seats]

    # Bucket by row, but only seats we have real coordinates for.
    by_row: dict[tuple, list[dict]] = {}
    for s in free_seats:
        if s.get("column") is None or s.get("row_no") is None:
            continue
        by_row.setdefault((s.get("area", ""), s["row_no"]), []).append(s)

    groups: list[list[dict]] = []
    for seats in by_row.values():
        seats.sort(key=lambda s: s["column"])
        run: list[dict] = []
        for seat in seats:
            if run and seat["column"] == run[-1]["column"] + 1:
                run.append(seat)
            else:
                run = [seat]
            # Emit every window of `size` within the contiguous run.
            if len(run) >= size:
                groups.append(run[-size:])
    return groups
