# cinema-alert

Get a phone notification when cinema tickets you want become available.

> **Not affiliated with, endorsed by, or connected to Finnkino.** This is an
> independent hobby project that reads Finnkino's public website the same way a
> browser does. "Finnkino" is their trademark and is used here only to say which
> cinemas the tool currently supports.

Two tools:

| Tool | What it does |
|---|---|
| `cinema-alert` | Tells you when a screening **goes on sale**. |
| `cinema-alert-seats` | Tells you when **seats free up** (cancellations). |

Works with any Finnkino cinema in Finland.

---

## Why

Finnkino only sells tickets about a week ahead. The show you want doesn't exist
yet when you look — and once it does, the good seats go fast. This checks for
you and pings your phone.

If a show is already full, people cancel all the time. `seatwatch` catches those
within minutes.

---

## Setup

Needs Python 3.9+.

```bash
pip install -e ".[web]"
```

### The easy way: use the web UI

```bash
cinema-alert-web
```

Open <http://localhost:8765> and fill in the form — cinema, screen, days, times,
how many seats and whether they need to be together. It writes your config for
you, and can send a test notification to check your phone is set up.

There's a **seat map** too: click *Choose seats on a map* to pick exactly which
seats you'd accept. The layout comes from Finnkino, so it matches the real room
— aisles, sofa seats and all.

To open it from your phone on the same wifi, use
`cinema-alert-web --host 0.0.0.0`.

Prefer editing files by hand? Carry on below.

---

### 1. Find your cinema and screen

```bash
cinema-alert cinemas
cinema-alert screens "Itis"
```

```
Screens at Itis Helsinki (1162):
  - IMAX
  - LUXE 3
  - Sali 2 ...
```

### 2. Check what's playing

```bash
cinema-alert shows "Itis" --screen IMAX
```

```
Itis Helsinki - 2026-08-01 (3 shows)
  Sat 01.08 14:15  The Odyssey  [IMAX | 2D/IMAX]
  Sat 01.08 18:15  The Odyssey  [IMAX | 2D/IMAX]
```

### 3. Set up notifications

[ntfy](https://ntfy.sh) is free and needs no account. Install the app, pick a
long random topic name, subscribe to it.

### 4. Write your config

```bash
cp config.example.yaml config.yaml
```

```yaml
watches:
  - name: "Itis IMAX weekend"
    cinema: "Itis"
    screen_contains: ["imax"]
    weekdays: [fri, sat, sun]
    latest_start: "19:00"     # must start at or before 7pm
    target_weekend: "next"

notify:
  ntfy:
    topic: "your-long-random-topic"
```

### 5. Try it

```bash
cinema-alert run --dry-run -v
```

`--dry-run` shows what it found without notifying anyone.

---

## Watching for cancellations

```bash
cp seatwatch.example.yaml seatwatch.yaml
```

```yaml
shows:
  - name: "Itis IMAX weekend"
    cinema: "Itis"
    screen_contains: ["imax"]
    weekdays: [fri, sat, sun]

    seats_needed: 2      # you need 2 tickets
    together: true       # sitting next to each other

    preferred_seats:
      rows: ["6", "7"]   # optional
```

See a show's seat map:

```bash
cinema-alert-seats shows "Itis" --screen IMAX   # get the show id
cinema-alert-seats seats 1162-7942
```

```
32 free of 350 seats

  row   1  XXXX....XXX...
  row   2  ..XXXXXXXX....
  . = free   X = taken
```

**How it spots cancellations:** each run remembers what was free. Next run,
anything new is a cancellation. The first run stays quiet — it's just recording
a starting point.

**Seats together:** with `together: true` you're only alerted when two
neighbouring seats open up. Two free seats on opposite sides of the room won't
trigger it.

**Wheelchair spaces** are skipped by default. If you need one:

```yaml
accessible: only     # exclude (default) | include | only
```

---

## Config options

Both configs use the same filters:

| Option | What it does |
|---|---|
| `cinema` | `"Itis"` or the id `1162`. Required. |
| `screen_contains` | The screen: `["imax"]`, `["luxe"]` |
| `format_contains` | The format: `["imax"]`, `["3d"]` |
| `title_contains` | The film: `["odyssey"]` |
| `weekdays` | `[fri, sat, sun]` — omit for any day |
| `earliest_start` / `latest_start` | `"19:00"` — limits on **start** time |
| `target_weekend` | `"this"` or `"next"` |
| `scan_days` | Days ahead to look (1–31, default 14) |

`seatwatch.yaml` also takes `seats_needed`, `together`, `preferred_seats`,
`only_when_sold_out` and `accessible`.

> **Watch out:** at Itis, *The Odyssey* is a **film**. The screen is called
> **IMAX**. Use `title_contains` for films, `screen_contains` for screens.

---

## Running it automatically

Every 10 minutes is plenty.

**Windows:**

```powershell
schtasks /create /tn "cinema-alert" /sc minute /mo 10 ^
  /tr "python -m cinema_alert.watch --config C:\path\to\config.yaml run"
```

**Linux/macOS:**

```cron
*/10 * * * * cd /path/to/finnkino_poller && python -m cinema_alert.watch run
```

**Always on, for free:** see [deploy/HOSTING.md](deploy/HOSTING.md) for setting
it up on a free Oracle Cloud server. (Your phone can't do this — iOS kills
background apps, so it can only receive the alerts.)

It remembers what it already told you in `~/.cinema_alert_state.json`, so you
won't get the same alert twice. No database needed.

---

## Notifications

Set up any of these under `notify:`:

- **ntfy** — free, no account. Keep your topic name long and random, since
  anyone who knows it can read your alerts.
- **Telegram** — make a bot with [@BotFather](https://t.me/botfather).
- **Email** — any SMTP server, e.g. a Gmail app password.

---

## How it works

Finnkino's old public XML API is gone (every URL returns 404). This uses their
current backend, which needs a token — but the site publishes that token in its
own homepage, so no login is needed. Seat data comes back as JSON, so there's no
browser automation or screen-scraping involved.

Details: [API_NOTES.md](API_NOTES.md).

---

## Limits

- It only reads. It tells you seats are free; you book them yourself.
- It uses an undocumented API, so Finnkino could change it. `API_NOTES.md`
  explains how to find the new endpoints if that happens.
- Check every few minutes, not every few seconds.

MIT licensed — see [LICENSE](LICENSE).
