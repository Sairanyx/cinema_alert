#!/usr/bin/env python3
"""
cinema-alert: get notified when specific Finnkino screenings go on sale.

Finnkino releases tickets in a rolling window (typically ~1 week ahead). This
polls the current Vista API and notifies you the moment NEW screenings appear
that match your rules — cinema, screen (IMAX / LUXE / ...), film, weekday,
start time, date window — so you can book while every seat is still open.

De-duplicates against a state file, so you're only told about genuinely new shows.

    cinema-alert cinemas                 # list cinemas
    cinema-alert screens "Itis"          # list screens at a cinema
    cinema-alert run --dry-run -v        # see what matches, notify nobody
    cinema-alert run                     # the real thing (from cron)
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from cinema_alert.api import FinnkinoAPI, FinnkinoError, Showtime

DEFAULT_STATE = Path.home() / ".cinema_alert_state.json"
WEEKDAY_MAP = {"mon": 0, "tue": 1, "wed": 2, "thu": 3,
               "fri": 4, "sat": 5, "sun": 6}


# --------------------------- Config ---------------------------

@dataclass
class Watch:
    name: str
    cinema: str
    screen_contains: list[str] = field(default_factory=list)   # "imax", "luxe"
    format_contains: list[str] = field(default_factory=list)   # "imax", "3d"
    title_contains: list[str] = field(default_factory=list)
    weekdays: list[int] = field(default_factory=list)          # empty = any
    # Specific calendar dates picked in the UI. When set, only these dates
    # count — weekdays/target_weekend/scan_days are ignored.
    dates: list[dt.date] = field(default_factory=list)
    earliest_start: dt.time | None = None
    latest_start: dt.time | None = None
    scan_days: int = 14
    target_weekend: str | None = None                          # "this"|"next"
    # Seat wishes are only acted on by seatwatch, but they're accepted here so
    # the UI can remember where you'd like to sit before a show goes on sale.
    preferred_seats: dict = field(default_factory=dict)

    @staticmethod
    def from_dict(d: dict) -> "Watch":
        def as_list(v):
            if v is None:
                return []
            return [str(x).lower() for x in (v if isinstance(v, list) else [v])]

        def parse_time(v):
            if v in (None, ""):
                return None
            try:
                h, m = str(v).split(":")
                return dt.time(int(h), int(m))
            except ValueError:
                raise SystemExit(f"Bad time '{v}' in watch '{d.get('name')}' "
                                 f"(expected HH:MM).")

        weekdays = []
        for w in as_list(d.get("weekdays")):
            key = w.strip()[:3]
            if key not in WEEKDAY_MAP:
                raise SystemExit(f"Bad weekday '{w}' in watch '{d.get('name')}'.")
            weekdays.append(WEEKDAY_MAP[key])

        if "cinema" not in d or "name" not in d:
            raise SystemExit("Each watch needs at least 'name' and 'cinema'.")

        # A key can be present but null (e.g. from a blank form field), so
        # .get(key, default) isn't enough — fall back on None too.
        def num(key, default):
            v = d.get(key)
            if v in (None, ""):
                return default
            try:
                return int(v)
            except (TypeError, ValueError):
                raise SystemExit(
                    f"'{key}' must be a whole number in watch '{d.get('name')}'.")

        # `auditorium_contains` was the old key; keep accepting it.
        screens = as_list(d.get("screen_contains") or d.get("auditorium_contains"))

        dates = []
        for raw in (d.get("dates") or []):
            if isinstance(raw, dt.date):
                dates.append(raw)
                continue
            try:
                dates.append(dt.date.fromisoformat(str(raw)))
            except ValueError:
                raise SystemExit(
                    f"Bad date '{raw}' in watch '{d.get('name')}' "
                    f"(expected YYYY-MM-DD).")

        return Watch(
            name=str(d["name"]),
            cinema=str(d["cinema"]),
            screen_contains=screens,
            format_contains=as_list(d.get("format_contains")),
            title_contains=as_list(d.get("title_contains")),
            weekdays=weekdays,
            dates=sorted(set(dates)),
            earliest_start=parse_time(d.get("earliest_start")),
            latest_start=parse_time(d.get("latest_start")),
            scan_days=num("scan_days", 14),
            target_weekend=d.get("target_weekend") or None,
            preferred_seats=d.get("preferred_seats") or {},
        )

    def matches(self, s: Showtime, wanted_dates: set[dt.date] | None) -> bool:
        when = s.starts_at
        # Explicitly picked dates win over every other date rule.
        if self.dates:
            if when.date() not in set(self.dates):
                return False
        elif wanted_dates is not None and when.date() not in wanted_dates:
            return False
        if self.weekdays and when.weekday() not in self.weekdays:
            return False
        if self.earliest_start and when.time() < self.earliest_start:
            return False
        if self.latest_start and when.time() > self.latest_start:
            return False
        if self.screen_contains and not any(
                t in s.screen_name.lower() for t in self.screen_contains):
            return False
        if self.format_contains:
            blob = " ".join(s.attributes).lower()
            if not any(t in blob for t in self.format_contains):
                return False
        if self.title_contains and not any(
                t in s.film_title.lower() for t in self.title_contains):
            return False
        return True


def load_config(path: Path) -> tuple[list[Watch], dict]:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as e:
        raise SystemExit(f"Couldn't parse {path}: {e}")
    if not data or "watches" not in data:
        raise SystemExit(f"Config {path} has no 'watches:' list.")
    return [Watch.from_dict(w) for w in data["watches"]], data.get("notify", {})


# --------------------------- Dates ---------------------------

def weekend_dates(target: str, today: dt.date | None = None) -> set[dt.date]:
    """Fri/Sat/Sun of this or next weekend."""
    today = today or dt.date.today()
    fri = today + dt.timedelta(days=(4 - today.weekday()) % 7)
    if target == "next":
        fri += dt.timedelta(days=7)
    return {fri, fri + dt.timedelta(days=1), fri + dt.timedelta(days=2)}


# --------------------------- Scan ---------------------------

def scan_watch(api: FinnkinoAPI, w: Watch, today: dt.date | None = None):
    """Return (matching showtimes, cinema name)."""
    site_id, site_name = api.resolve_site(w.cinema)
    today = today or dt.date.today()

    wanted = weekend_dates(w.target_weekend, today) if w.target_weekend else None
    if w.dates:
        # Specific dates picked in the calendar — fetch exactly those, and skip
        # any that have already passed.
        dates = [d for d in w.dates if d >= today]
    elif wanted:
        # Only fetch the days we actually care about.
        dates = sorted(d for d in wanted if d >= today)
    else:
        dates = [today + dt.timedelta(days=i)
                 for i in range(max(1, min(w.scan_days, 31)))]

    hits: list[Showtime] = []
    for d in dates:
        try:
            for s in api.showtimes(site_id, d):
                if w.matches(s, wanted):
                    hits.append(s)
        except FinnkinoError as e:
            print(f"  [{w.name}] {d}: {e}", file=sys.stderr)
    return hits, site_name


# --------------------------- State ---------------------------

def load_state(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            return {}
    return {}


def save_state(path: Path, state: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state, indent=2, sort_keys=True), encoding="utf-8")


# --------------------------- Notifiers ---------------------------

def notify_all(notifiers: dict, title: str, body: str,
               click_url: str | None = None) -> None:
    if not notifiers:
        print(f"(no notifiers configured)\n{title}\n{body}", file=sys.stderr)
        return
    if "ntfy" in notifiers:
        _notify_ntfy(notifiers["ntfy"], title, body, click_url)
    if "telegram" in notifiers:
        _notify_telegram(notifiers["telegram"], title, body)
    if "smtp" in notifiers:
        _notify_smtp(notifiers["smtp"], title, body)


def _notify_ntfy(cfg: dict, title: str, body: str, click_url: str | None) -> None:
    import requests
    server = str(cfg.get("server", "https://ntfy.sh")).rstrip("/")
    headers = {
        "Title": title,
        "Priority": str(cfg.get("priority", "high")),
        "Tags": str(cfg.get("tags", "clapper")),
    }
    if click_url:
        headers["Click"] = click_url
    if cfg.get("token"):
        headers["Authorization"] = f"Bearer {cfg['token']}"
    try:
        requests.post(f"{server}/{cfg['topic']}", data=body.encode("utf-8"),
                      headers=headers, timeout=20)
    except Exception as e:
        print(f"[ntfy] failed: {e}", file=sys.stderr)


def _notify_telegram(cfg: dict, title: str, body: str) -> None:
    import requests
    try:
        requests.post(
            f"https://api.telegram.org/bot{cfg['bot_token']}/sendMessage",
            json={"chat_id": cfg["chat_id"], "text": f"*{title}*\n{body}",
                  "parse_mode": "Markdown"},
            timeout=20,
        )
    except Exception as e:
        print(f"[telegram] failed: {e}", file=sys.stderr)


def _notify_smtp(cfg: dict, title: str, body: str) -> None:
    import smtplib
    from email.message import EmailMessage
    msg = EmailMessage()
    msg["Subject"] = title
    msg["From"] = cfg["from_addr"]
    msg["To"] = cfg["to_addr"]
    msg.set_content(body)
    try:
        with smtplib.SMTP(cfg["host"], int(cfg.get("port", 587)), timeout=20) as s:
            s.starttls()
            s.login(cfg["username"], cfg["password"])
            s.send_message(msg)
    except Exception as e:
        print(f"[smtp] failed: {e}", file=sys.stderr)


# --------------------------- Commands ---------------------------

def cmd_cinemas(args) -> None:
    api = FinnkinoAPI()
    for sid, name in sorted(api.sites(), key=lambda x: x[1]):
        print(f"{sid:>6}  {name}")


def cmd_screens(args) -> None:
    api = FinnkinoAPI()
    site_id, site_name = api.resolve_site(args.cinema)
    print(f"Screens at {site_name} ({site_id}):")
    for s in api.screens_at(site_id):
        print(f"  - {s}")


def cmd_shows(args) -> None:
    """Ad-hoc listing — handy for checking filters before writing config."""
    api = FinnkinoAPI()
    site_id, site_name = api.resolve_site(args.cinema)
    date = (dt.date.fromisoformat(args.date) if args.date else dt.date.today())
    shows = api.showtimes(site_id, date)
    if args.screen:
        shows = [s for s in shows if args.screen.lower() in s.screen_name.lower()]
    print(f"{site_name} - {date} ({len(shows)} shows)")
    for s in shows:
        flag = "  SOLD OUT" if s.is_sold_out else ""
        print(f"  {s.describe()}{flag}")


def cmd_run(args) -> None:
    cfg_path = Path(args.config).expanduser()
    if not cfg_path.exists():
        raise SystemExit(
            f"Config not found: {cfg_path}\n"
            f"Copy config.example.yaml to {cfg_path.name} and edit it."
        )
    watches, notifiers = load_config(cfg_path)
    state_path = Path(args.state).expanduser()
    state = load_state(state_path)
    api = FinnkinoAPI()

    total_new = 0
    for w in watches:
        try:
            hits, site_name = scan_watch(api, w)
        except FinnkinoError as e:
            print(f"[{w.name}] ERROR: {e}", file=sys.stderr)
            continue

        seen = set(state.get(w.name, []))
        new = [s for s in hits if s.id not in seen]
        new_ids = {s.id for s in new}

        if args.verbose or new:
            print(f"[{w.name}] {site_name}: {len(hits)} match, {len(new)} new")
        if args.verbose:
            for s in hits:
                print(f"    {'NEW ' if s.id in new_ids else '    '}{s.describe()}")

        if new:
            total_new += len(new)
            if not args.dry_run:
                body = "\n".join(s.describe() for s in new)
                notify_all(notifiers,
                           f"{w.name}: {len(new)} new screening(s)",
                           body, new[0].url)

        # Union with what we'd already seen, so a show briefly vanishing from
        # the feed doesn't re-notify when it comes back.
        state[w.name] = sorted(seen | {s.id for s in hits})

    if not args.dry_run:
        save_state(state_path, state)
    if args.verbose:
        print(f"Done. {total_new} new screening(s) across {len(watches)} watch(es).")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="cinema-alert",
        description="Notify when Finnkino screenings go on sale.")
    p.add_argument("--config", default="config.yaml")
    p.add_argument("--state", default=str(DEFAULT_STATE))
    sub = p.add_subparsers(dest="command")

    r = sub.add_parser("run", help="Check watches and notify.")
    r.add_argument("--dry-run", action="store_true",
                   help="Don't notify or save state.")
    r.add_argument("-v", "--verbose", action="store_true")
    r.set_defaults(func=cmd_run)

    c = sub.add_parser("cinemas", help="List all Finnkino cinemas.")
    c.set_defaults(func=cmd_cinemas)

    s = sub.add_parser("screens", help="List screens at a cinema.")
    s.add_argument("cinema")
    s.set_defaults(func=cmd_screens)

    sh = sub.add_parser("shows", help="List screenings on a date.")
    sh.add_argument("cinema")
    sh.add_argument("--date", help="YYYY-MM-DD (default: today)")
    sh.add_argument("--screen", help="Filter by screen name, e.g. IMAX")
    sh.set_defaults(func=cmd_shows)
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
