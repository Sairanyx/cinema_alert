#!/usr/bin/env python3
"""
cinema-alert-web: a small local web UI for setting up watches.

Start it, open the page, pick your cinema / screen / film / days / seats, and it
writes config.yaml and seatwatch.yaml for you. No YAML editing required.

    cinema-alert-web
    -> open http://localhost:8765

It binds to localhost only by default, so it isn't exposed to your network.
Use --host 0.0.0.0 to reach it from your phone on the same wifi.
"""

from __future__ import annotations

import argparse
import datetime as dt
import threading
from pathlib import Path

import yaml
from flask import Flask, jsonify, request, send_from_directory

from cinema_alert.api import FinnkinoAPI, FinnkinoError

app = Flask(__name__, static_folder=None)

# Where configs get written. Overridden by --dir.
CONFIG_DIR = Path.cwd()

# The API client is cheap to keep around, and it caches its auth token.
_api = None
_api_lock = threading.Lock()


def api() -> FinnkinoAPI:
    global _api
    with _api_lock:
        if _api is None:
            _api = FinnkinoAPI()
        return _api


STATIC = Path(__file__).parent / "static"


# --------------------------- pages ---------------------------

@app.after_request
def no_cache(resp):
    """Don't let the browser cache the UI.

    Editing the page and seeing the old version is a confusing failure that
    looks like a broken app, so the few bytes saved by caching aren't worth it
    for a local tool.
    """
    resp.headers["Cache-Control"] = "no-store, max-age=0"
    return resp


@app.route("/")
def index():
    return send_from_directory(STATIC, "index.html")


@app.route("/app.js")
def appjs():
    return send_from_directory(STATIC, "app.js")




@app.route("/style.css")
def stylecss():
    return send_from_directory(STATIC, "style.css")


@app.route("/img/<path:name>")
def images(name):
    """Optional decorative images. The page works fine without them.

    The extension is ignored: ask for `screen.jpg` and any of screen.png,
    screen.jpeg or screen.webp will do. Saves converting files by hand.
    """
    folder = STATIC / "img"
    stem = Path(name).stem.lower()
    if folder.is_dir():
        for f in sorted(folder.iterdir()):
            if (f.is_file() and f.stem.lower() == stem
                    and f.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".gif")):
                return send_from_directory(folder, f.name)
    return ("", 404)


# --------------------------- api ---------------------------

def _fail(e: Exception, code: int = 502):
    return jsonify({"error": str(e)}), code


@app.route("/api/cinemas")
def api_cinemas():
    try:
        return jsonify([{"id": i, "name": n} for i, n in
                        sorted(api().sites(), key=lambda x: x[1])])
    except FinnkinoError as e:
        return _fail(e)


@app.route("/api/screens")
def api_screens():
    site = request.args.get("site", "")
    if not site:
        return jsonify({"error": "missing site"}), 400
    try:
        return jsonify(api().screens_at(site))
    except FinnkinoError as e:
        return _fail(e)


@app.route("/api/films")
def api_films():
    """Distinct films playing at a cinema, for the film picker.

    Optionally narrowed to one screen, so choosing IMAX only offers the
    films actually showing on IMAX.
    """
    site = request.args.get("site", "")
    screen = (request.args.get("screen") or "").lower()
    if not site:
        return jsonify({"error": "missing site"}), 400
    try:
        days = max(1, min(int(request.args.get("days", 14)), 31))
    except ValueError:
        days = 14

    today = dt.date.today()
    films: dict[str, dict] = {}
    try:
        for i in range(days):
            for s in api().showtimes(site, today + dt.timedelta(days=i)):
                if screen and screen not in s.screen_name.lower():
                    continue
                if not s.film_title:
                    continue
                f = films.setdefault(s.film_title,
                                     {"title": s.film_title, "count": 0,
                                      "screens": set()})
                f["count"] += 1
                f["screens"].add(s.screen_name)
    except FinnkinoError as e:
        return _fail(e)

    out = [{"title": f["title"], "count": f["count"],
            "screens": sorted(f["screens"])} for f in films.values()]
    out.sort(key=lambda f: f["title"].lower())
    return jsonify(out)


@app.route("/api/shows")
def api_shows():
    """Showtimes for a cinema over the next N days, for previewing filters."""
    site = request.args.get("site", "")
    if not site:
        return jsonify({"error": "missing site"}), 400
    try:
        days = max(1, min(int(request.args.get("days", 7)), 21))
    except ValueError:
        days = 7

    today = dt.date.today()
    out = []
    try:
        for i in range(days):
            for s in api().showtimes(site, today + dt.timedelta(days=i)):
                out.append({
                    "id": s.id,
                    "title": s.film_title,
                    "screen": s.screen_name,
                    "starts": s.starts_at.isoformat(),
                    "date": s.starts_at.strftime("%a %d.%m"),
                    "time": s.starts_at.strftime("%H:%M"),
                    "weekday": s.starts_at.weekday(),
                    "formats": s.attributes,
                    "sold_out": s.is_sold_out,
                })
    except FinnkinoError as e:
        return _fail(e)
    return jsonify(out)


@app.route("/api/seatmap")
def api_seatmap():
    """The drawable seating grid for one showtime, with live availability."""
    sid = request.args.get("showtime", "")
    if not sid:
        return jsonify({"error": "missing showtime"}), 400
    try:
        return jsonify(api().seat_map(sid))
    except FinnkinoError as e:
        return _fail(e)


# --------------------------- config read/write ---------------------------

WATCH_FILE = "config.yaml"
SEAT_FILE = "seatwatch.yaml"


def _read_yaml(name: str) -> dict:
    p = CONFIG_DIR / name
    if not p.exists():
        return {}
    try:
        return yaml.safe_load(p.read_text(encoding="utf-8")) or {}
    except yaml.YAMLError:
        return {}


@app.route("/api/config", methods=["GET"])
def get_config():
    return jsonify({
        "watches": _read_yaml(WATCH_FILE).get("watches", []),
        "shows": _read_yaml(SEAT_FILE).get("shows", []),
        "notify": (_read_yaml(WATCH_FILE).get("notify")
                   or _read_yaml(SEAT_FILE).get("notify") or {}),
        "dir": str(CONFIG_DIR),
    })


@app.route("/api/config", methods=["POST"])
def save_config():
    data = request.get_json(silent=True) or {}
    notify = data.get("notify") or {}
    watches = data.get("watches") or []
    shows = data.get("shows") or []

    # Validate by round-tripping through the real config parsers, so the UI
    # can't write something the watcher would choke on.
    from cinema_alert.watch import Watch
    from cinema_alert.seatwatch import SeatWatch
    try:
        for w in watches:
            Watch.from_dict(w)
        for s in shows:
            SeatWatch.from_dict(s)
    except SystemExit as e:
        return jsonify({"error": str(e)}), 400

    written = []
    if watches:
        (CONFIG_DIR / WATCH_FILE).write_text(
            yaml.safe_dump({"watches": watches, "notify": notify},
                           allow_unicode=True, sort_keys=False),
            encoding="utf-8")
        written.append(WATCH_FILE)
    if shows:
        (CONFIG_DIR / SEAT_FILE).write_text(
            yaml.safe_dump({"shows": shows, "notify": notify},
                           allow_unicode=True, sort_keys=False),
            encoding="utf-8")
        written.append(SEAT_FILE)

    return jsonify({"ok": True, "written": written, "dir": str(CONFIG_DIR)})


@app.route("/api/test-notify", methods=["POST"])
def test_notify():
    """Send a test notification so you can confirm your phone gets it."""
    from cinema_alert.watch import notify_all
    notify = (request.get_json(silent=True) or {}).get("notify") or {}
    if not notify:
        return jsonify({"error": "No notification settings given."}), 400
    try:
        notify_all(notify, "cinema-alert test",
                   "If you can read this on your phone, notifications work.",
                   "https://www.finnkino.fi/")
    except Exception as e:
        return jsonify({"error": str(e)}), 502
    return jsonify({"ok": True})


@app.route("/api/matching-shows", methods=["POST"])
def matching_shows():
    """Shows matching the current filters that have seats on sale now.

    Used by the seat picker to offer a real screening to pick seats from.
    """
    from cinema_alert.watch import Watch, scan_watch
    d = request.get_json(silent=True) or {}
    # Seat maps only exist for shows already on sale, so ignore any
    # "next weekend" restriction and look at what's bookable today.
    d = {**d}
    d.pop("target_weekend", None)
    d.setdefault("scan_days", 14)
    try:
        w = Watch.from_dict(d)
    except SystemExit as e:
        return jsonify({"error": str(e)}), 400
    try:
        hits, _ = scan_watch(api(), w)
    except FinnkinoError as e:
        return _fail(e)
    return jsonify([{"id": s.id, "text": s.describe()} for s in hits[:40]])


@app.route("/api/preview", methods=["POST"])
def preview():
    """Show which screenings a watch would match right now."""
    from cinema_alert.watch import Watch, scan_watch
    d = request.get_json(silent=True) or {}
    try:
        w = Watch.from_dict(d)
    except SystemExit as e:
        return jsonify({"error": str(e)}), 400
    try:
        hits, site_name = scan_watch(api(), w)
    except FinnkinoError as e:
        return _fail(e)
    return jsonify({
        "cinema": site_name,
        "count": len(hits),
        "shows": [{"id": s.id, "text": s.describe(),
                   "sold_out": s.is_sold_out} for s in hits[:60]],
    })


# --------------------------- entry point ---------------------------

def main(argv=None) -> None:
    global CONFIG_DIR
    p = argparse.ArgumentParser(
        prog="cinema-alert-web",
        description="Web UI for setting up Finnkino watches.")
    p.add_argument("--host", default="127.0.0.1",
                   help="0.0.0.0 to allow phones on your wifi (default: localhost)")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--dir", default=str(Path.cwd()),
                   help="Where to read/write config files")
    args = p.parse_args(argv)

    CONFIG_DIR = Path(args.dir).expanduser().resolve()
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)

    print(f"Config directory: {CONFIG_DIR}")
    print(f"Open http://localhost:{args.port}")
    if args.host == "0.0.0.0":
        print("Reachable from other devices on your network.")
    app.run(host=args.host, port=args.port, debug=False)


if __name__ == "__main__":
    main()
