#!/usr/bin/env python3
"""
cinema-alert-seats: watch specific screenings for seats freeing up.

Finnkino's Vista API exposes per-seat availability as JSON, so this needs no
browser and no scraping — it just asks the API which seats are free, and tells
you when a seat you want appears (i.e. somebody cancelled).

You describe the shows you care about the same way as in the schedule watcher
(cinema + screen + film + days), and optionally which seats you'd accept.

    cinema-alert-seats shows "Itis" --screen IMAX      # find shows + ids
    cinema-alert-seats seats <showtime-id>             # current seat map
    cinema-alert-seats run --dry-run -v                # what would notify
    cinema-alert-seats run                             # the real thing
"""

from __future__ import annotations

import argparse
import datetime as dt
import sys
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from cinema_alert.api import FinnkinoAPI, FinnkinoError, adjacent_groups
from cinema_alert.watch import (
    Watch, load_state, save_state, notify_all, scan_watch,
)

DEFAULT_STATE = Path.home() / ".finnkino_seatwatch_state.json"


# --------------------------- Config ---------------------------

@dataclass
class SeatPref:
    """Which seats you'd accept. Empty everything = any seat at all."""
    rows: list[str] = field(default_factory=list)      # ["6", "7"] or ["F"]
    seats: list[str] = field(default_factory=list)     # ["6-12", "F12"]
    areas: list[str] = field(default_factory=list)     # ["IMAX", "LUXE"]

    @property
    def any_seat(self) -> bool:
        return not (self.rows or self.seats or self.areas)

    def matches(self, seat: dict) -> bool:
        if self.any_seat:
            return True
        if self.areas and seat.get("area", "").lower() in self.areas:
            return True
        if self.rows and str(seat.get("row", "")).lower() in self.rows:
            return True
        if self.seats:
            label = str(seat.get("label", "")).lower()
            compact = label.replace("-", "").replace(" ", "")
            for want in self.seats:
                if want.replace("-", "").replace(" ", "") == compact or want == label:
                    return True
        return False

    @staticmethod
    def from_dict(d: dict) -> "SeatPref":
        def as_list(v):
            if v is None:
                return []
            return [str(x).strip().lower()
                    for x in (v if isinstance(v, list) else [v])]
        return SeatPref(rows=as_list(d.get("rows")),
                        seats=as_list(d.get("seats")),
                        areas=as_list(d.get("areas")))


@dataclass
class SeatWatch:
    """A watch over screenings, plus the seats you want in them."""
    name: str
    watch: Watch                  # which screenings (reuses schedule matching)
    prefs: SeatPref
    # Row 6 in IMAX is a different seat from row 6 in LUXE 3, so when an alert
    # covers several screens each one gets its own preferences. Keyed by screen
    # name in lowercase; `prefs` above is the fallback for anything unlisted.
    per_screen: dict = field(default_factory=dict)
    only_sold_out: bool = False   # only bother when the show is otherwise full
    seats_needed: int = 1         # how many tickets you need
    together: bool = True         # must they be side by side?
    # Wheelchair spaces are skipped by default so the tool doesn't hand
    # accessible seating to people who don't need it. Set accessible: true
    # (or "only") if you DO need it.
    accessible: str = "exclude"   # "exclude" | "include" | "only"

    @staticmethod
    def from_dict(d: dict) -> "SeatWatch":
        if "name" not in d or "cinema" not in d:
            raise SystemExit("Each show watch needs 'name' and 'cinema'.")
        raw_n = d.get("seats_needed")
        try:
            n = 1 if raw_n in (None, "") else int(raw_n)
        except (TypeError, ValueError):
            raise SystemExit(f"seats_needed must be a number in '{d.get('name')}'.")
        if n < 1:
            raise SystemExit(f"seats_needed must be >= 1 in '{d.get('name')}'.")

        # accessible: false/true are friendlier spellings of exclude/include.
        raw = d.get("accessible", "exclude")
        if isinstance(raw, bool):
            acc = "include" if raw else "exclude"
        else:
            acc = str(raw).strip().lower()
        if acc not in ("exclude", "include", "only"):
            raise SystemExit(
                f"accessible must be exclude/include/only in '{d.get('name')}'.")

        # Per-screen seat wishes: {"imax": {"rows": [...]}, "luxe 3": {...}}
        per_screen = {}
        for screen, prefs in (d.get("seats_by_screen") or {}).items():
            per_screen[str(screen).strip().lower()] = SeatPref.from_dict(prefs or {})

        return SeatWatch(
            name=str(d["name"]),
            watch=Watch.from_dict(d),
            prefs=SeatPref.from_dict(d.get("preferred_seats") or {}),
            per_screen=per_screen,
            only_sold_out=bool(d.get("only_when_sold_out", False)),
            seats_needed=n,
            together=bool(d.get("together", True)),
            accessible=acc,
        )

    def prefs_for(self, screen_name: str) -> SeatPref:
        """Preferences for one screen, falling back to the shared ones."""
        if self.per_screen:
            key = (screen_name or "").strip().lower()
            if key in self.per_screen:
                return self.per_screen[key]
            # Screen names vary ("LUXE 3" vs "luxe"), so allow a loose match.
            for k, v in self.per_screen.items():
                if k and (k in key or key in k):
                    return v
        return self.prefs

    def find_options(self, free: list[dict], screen_name: str = "") -> list[str]:
        """Turn free seats into the bookable options worth alerting about.

        Each returned string is one option, e.g. "6-11+6-12" for a pair of
        neighbouring seats, or "6-12" for a single.
        """
        prefs = self.prefs_for(screen_name)
        wanted = [s for s in free if prefs.matches(s)]
        if self.seats_needed == 1:
            return sorted(s["label"] for s in wanted)
        # Wheelchair spaces aren't laid out in a contiguous grid, so requiring
        # strict adjacency there would never match. Treat them as "any N".
        if not self.together or self.accessible == "only":
            # Enough seats anywhere in the show is good enough.
            if len(wanted) >= self.seats_needed:
                return ["+".join(sorted(s["label"] for s in wanted)[:self.seats_needed])]
            return []
        return sorted(
            "+".join(s["label"] for s in group)
            for group in adjacent_groups(wanted, self.seats_needed)
        )


def load_seat_config(path: Path) -> tuple[list[SeatWatch], dict]:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as e:
        raise SystemExit(f"Couldn't parse {path}: {e}")
    if not data or "shows" not in data:
        raise SystemExit(f"Config {path} has no 'shows:' list.")
    return [SeatWatch.from_dict(s) for s in data["shows"]], data.get("notify", {})


# --------------------------- Commands ---------------------------

def cmd_shows(args) -> None:
    api = FinnkinoAPI()
    site_id, site_name = api.resolve_site(args.cinema)
    date = dt.date.fromisoformat(args.date) if args.date else dt.date.today()
    shows = api.showtimes(site_id, date)
    if args.screen:
        shows = [s for s in shows if args.screen.lower() in s.screen_name.lower()]
    print(f"{site_name} - {date}")
    for s in shows:
        flag = "  SOLD OUT" if s.is_sold_out else ""
        print(f"  {s.id:>12}  {s.describe()}{flag}")


def cmd_seats(args) -> None:
    """Print the seat map for one screening."""
    api = FinnkinoAPI()
    avail = api.seat_availability(args.showtime_id)
    layout = api.seat_layout(args.showtime_id)
    if not avail:
        raise SystemExit("No seat data (unallocated seating, or bad showtime id).")

    rows: dict[str, list[tuple[str, bool]]] = {}
    for sid, status in avail.items():
        info = layout.get(sid, {"row": "?", "seat": sid})
        rows.setdefault(str(info["row"]), []).append(
            (str(info["seat"]), status == "Available"))

    free = sum(1 for v in avail.values() if v == "Available")
    print(f"{free} free of {len(avail)} seats\n")

    def rk(r):
        return (0, int(r)) if str(r).isdigit() else (1, str(r))

    for row in sorted(rows, key=rk):
        seats = sorted(rows[row], key=lambda x: rk(x[0]))
        cells = "".join("." if ok else "X" for _, ok in seats)
        print(f"  row {row:>3}  {cells}")
    print("\n  . = free   X = taken")


def cmd_run(args) -> None:
    cfg_path = Path(args.config).expanduser()
    if not cfg_path.exists():
        raise SystemExit(
            f"Config not found: {cfg_path}\n"
            f"Copy seatwatch.example.yaml to {cfg_path.name} and edit it.")
    watches, notifiers = load_seat_config(cfg_path)
    state_path = Path(args.state).expanduser()
    state = load_state(state_path)
    api = FinnkinoAPI()

    for sw in watches:
        try:
            shows, site_name = scan_watch(api, sw.watch)
        except FinnkinoError as e:
            print(f"[{sw.name}] ERROR: {e}", file=sys.stderr)
            continue

        if sw.only_sold_out:
            shows = [s for s in shows if s.is_sold_out]

        if args.verbose:
            print(f"[{sw.name}] {site_name}: watching {len(shows)} screening(s)")

        for show in shows:
            try:
                free = api.free_seats(
                    show.id, include_accessible=sw.accessible != "exclude")
            except FinnkinoError as e:
                print(f"  {show.id}: {e}", file=sys.stderr)
                continue
            if sw.accessible == "only":
                free = [s for s in free
                        if "wheelchair" in str(s.get("type", "")).lower()]

            options = sw.find_options(free, show.screen_name)
            key = f"{sw.name}::{show.id}"
            first_run = key not in state
            before = set(state.get(key, []))
            now = set(options)

            # Options available now that weren't before == someone cancelled.
            # On the very first sighting we only record state, otherwise every
            # already-free seat would alert immediately.
            newly_free = sorted(now - before)

            if args.verbose:
                what = (f"{sw.seats_needed} together" if sw.seats_needed > 1
                        and sw.together else f"{sw.seats_needed} seat(s)")
                print(f"  {show.describe()}: {len(options)} option(s) for {what}"
                      + (f", {len(newly_free)} new" if newly_free else ""))

            if newly_free and not first_run:
                body = (f"{show.describe()}\n"
                        f"Now available: {', '.join(newly_free[:20])}")
                if args.dry_run:
                    print(f"    WOULD NOTIFY: {body}")
                else:
                    notify_all(notifiers, f"{sw.name}: seats opened!",
                               body, show.url)

            state[key] = sorted(now)

    if not args.dry_run:
        save_state(state_path, state)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="cinema-alert-seats",
        description="Watch Finnkino screenings for seats freeing up.")
    p.add_argument("--config", default="seatwatch.yaml")
    p.add_argument("--state", default=str(DEFAULT_STATE))
    sub = p.add_subparsers(dest="command")

    r = sub.add_parser("run", help="Check seats and notify on cancellations.")
    r.add_argument("--dry-run", action="store_true")
    r.add_argument("-v", "--verbose", action="store_true")
    r.set_defaults(func=cmd_run)

    s = sub.add_parser("shows", help="List screenings with their ids.")
    s.add_argument("cinema")
    s.add_argument("--date")
    s.add_argument("--screen")
    s.set_defaults(func=cmd_shows)

    m = sub.add_parser("seats", help="Show the seat map for one screening.")
    m.add_argument("showtime_id")
    m.set_defaults(func=cmd_seats)
    return p


def main(argv=None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    if not getattr(args, "command", None):
        args = parser.parse_args(list(argv or []) + ["run"])
    try:
        args.func(args)
    except FinnkinoError as e:
        raise SystemExit(f"Finnkino API error: {e}")


if __name__ == "__main__":
    main()
