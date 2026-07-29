# Where we left off

Everything below works and is pushed. Roughly an hour of work left.

## Start the app

```bash
cd c:\Users\eddie\dev\finkkino_poller
python -m cinema_alert.web
```

Then open <http://localhost:8765>. Leave the terminal open; Ctrl+C stops it.

**Restart the server after any Python change.** A browser reload is only enough
for HTML/CSS/JS. (That's what caused the "Couldn't load shows" bug.)

## Tomorrow

1. **Change the ntfy topic.** It's currently `t`, which anyone could guess and
   read. Hit *Random* in the UI, then subscribe to that topic in the ntfy app.
2. **Send a test notification** and confirm it reaches the phone.
3. **Deploy to Oracle Cloud** so it runs while the laptop is closed —
   [deploy/HOSTING.md](deploy/HOSTING.md) has the steps.
4. **Add the honesty line to the README** (see below).

## Known gaps

- Seat preferences are stored as row/seat labels, so they apply to every
  matching show. Fine for one screen; ambiguous if watching two screens whose
  rows are numbered the same.
- No tests yet. The logic in `adjacent_groups` and `collapseToRows` is the
  most worth covering.
- `cinema-alert-web` only writes config — it doesn't run the watcher. That's
  `watch run` / `seatwatch run`, which is what goes on the server.

## Good first changes to make yourself

Small, real, and self-contained:

- `--once` flag for the watchers (run a single check, print, exit).
- "Only sold-out shows" toggle in the UI -> `only_when_sold_out` already
  exists in `seatwatch.py`, it just isn't exposed.
- Room info wording in `app.js` (`roomInfo`).
- Tests for `adjacent_groups` in `api.py` — pure function, easy to test.

## For the README, before showing anyone

Add something like:

> Built with AI assistance (Claude Code). Architecture, product decisions,
> testing and debugging mine.

That reads as confidence. The seat-map row order bug is a good story: the map
was drawn back-to-front because Vista's internal `rowNumber` runs opposite to
the row labels the cinema uses — caught by noticing the free Odyssey seats
were near the screen in reality but at the back on screen.
