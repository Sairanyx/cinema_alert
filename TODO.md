# Where we left off

The app works. This is what's queued next.

## Start the app

```bash
cd c:\Users\eddie\dev\finkkino_poller
python -m cinema_alert.web
```

Then open <http://localhost:8765>. Leave the terminal open; Ctrl+C stops it.

**Restart the server after any Python change.** A browser reload is only enough
for HTML/CSS/JS.

---

## NEXT SESSION: the cinematic redesign

Turn the form into a scroll-driven cinema experience. The concept holds
together because the ticket doesn't just animate, it *becomes* the interface.

### The opening (1 to 1.5s, no longer)

Viewer sits back in a dark auditorium, seats in the foreground, screen small in
the distance. Camera pushes slowly toward the screen. Projector light, dust,
subtle room glow.

A CinemaAlert ticket appears centre, tears along its perforated edge, tilts in
3D, flies toward the screen, expands into the first frame of the app. Projector
flickers on. Scrolling unlocks.

Line on the ticket: **"Your seat is waiting."**

### The main page

Auditorium stays pinned; content moves *inside* the screen. Each step enters
like a new scene, the previous one cuts or fades away. Auditorium lighting
shifts subtly to match. Scroll progress reads like a film timeline.

Five scenes replacing the current all-at-once form:

1. **Choose the alert** — two large choices styled as film posters / title cards
2. **Choose the screening** — cinema, format, film. Posters slide across like a
   reel.
3. **Choose your seats** — miniature auditorium map: count, rows, area,
   accessibility
4. **Notification details** — deliberately plain. Animation must not make typing
   awkward.
5. **Confirmation** — "Your watcher is now running", then the details as a
   ticket or booking receipt

### Visual rule that makes it work

Realistic auditorium **frame**, stylised graphic app **inside the screen**.
Photorealism everywhere would wreck usability. Inside stays: dark charcoal,
muted cream, CinemaAlert red, condensed display type, perforations, film strips,
projector grain, slightly imperfect analogue motion.

### Technical approach

- `position: sticky` cinema stage, roughly 500 to 700vh of scroll
- One timeline driving both camera and scenes
- CSS transforms for scale, perspective, opacity
- GSAP ScrollTrigger for the sequencing
- Lenis for smooth scroll only
- SVG or CSS mask for the ticket tear
- Video/WebGL only where it genuinely earns its place

```html
<main class="cinema-experience">
  <section class="intro"><div class="ticket">...</div></section>
  <section class="auditorium-scroll">
    <div class="auditorium-sticky">
      <div class="cinema-screen">
        <section class="scene scene-alert">...</section>
        <section class="scene scene-film">...</section>
        <section class="scene scene-seats">...</section>
        <section class="scene scene-contact">...</section>
        <section class="scene scene-confirmation">...</section>
      </div>
      <div class="cinema-seats"></div>
    </div>
  </section>
</main>
```

### Non-negotiable: the escape hatch

A **"Skip intro / Quick setup"** control that drops straight to the plain
accessible form. Protects repeat visitors, mobile, reduced-motion users, and
anyone who just wants an alert set up in thirty seconds.

First visit feels like a film. Every visit after that feels like a tool.

### Honest risks to weigh before building

- **Scroll-jacking is the most complained-about pattern on the web.** The skip
  control and `prefers-reduced-motion` support aren't nice-to-haves here.
- **Forms inside animated frames get fiddly** — focus, keyboard, mobile
  viewport, on-screen keyboards covering fields. Scene 4 especially should stay
  close to plain.
- **GSAP + Lenis is roughly 100KB** on a page that's currently tiny.
- Keep the working form intact behind the skip route, so a broken animation
  never blocks setting an alert.
- The browser tests in `tests/` cover the current UI. They'll need rewriting for
  the scenes, and the escape-hatch form should stay covered throughout.

---

## Earlier queue (done)

### 1. Split the two features properly  ← biggest one

**The problem.** Both tabs share one form. Switching tabs keeps every field, and
Save only writes the file for the tab you're on. So you can configure feature 1,
switch to feature 2, hit Save, and silently write a second config built from
feature 1's leftovers. Confusing and wrong.

**How it actually works underneath** (this part is fine, the UI just hides it):

| Feature | Writes | Run by | Alerts when |
|---|---|---|---|
| 1. New tickets on sale | `config.yaml` | `cinema_alert.watch` | a matching show first appears |
| 2. Cancellations | `seatwatch.yaml` | `cinema_alert.seatwatch` | a wanted seat frees up |

Two independent watchers, two independent alert streams. You can run one or both.

**What to change:**
- Feature 1: **remove the seat picker entirely.** Nothing is on sale, so there
  are no seats to choose. It's only "tell me when this exists".
- Feature 2: keep seats (that's the whole point, and you can pick seats that
  are currently *taken*, since those are the ones that can be cancelled).
- Make each feature its own self-contained block with its own Save button, and
  show which alerts are currently active.
- Switching tabs must not carry state across. Either reset, or load whatever
  that feature already has saved.

### 2. Calendar date picker, both features

Replace the Mon–Sun weekday buttons with a real calendar showing actual dates.

- Multi-select by clicking, and **drag across days** like the seat map does.
- Match the app's CSS (Bebas Neue headings, red accent, ticket-stub feel).
- Needed on **both** features.
- Keep weekday shortcuts too ("every Fri/Sat/Sun"), picking 12 individual
  Fridays by hand would be tedious.
- Config already supports `target_weekend` and `scan_days`; specific dates will
  need a new key (e.g. `dates: ["2026-08-07", ...]`) added to `Watch.from_dict`
  in `watch.py`, plus matching validation.

### 3. Fix the seats image fringing

Zoom in and there's a white halo between the seats, leftover from the
background removal, not a CSS problem.

Fixable in code: walk the alpha channel and knock out near-white pixels at the
edges. Roughly:

```python
from PIL import Image
im = Image.open("cinema_alert/static/img/seats.png").convert("RGBA")
px = im.load()
for y in range(im.height):
    for x in range(im.width):
        r, g, b, a = px[x, y]
        if a > 0 and r > 225 and g > 225 and b > 225:
            px[x, y] = (r, g, b, 0)      # drop white fringe
im.save("cinema_alert/static/img/seats.png")
```

**Crispness is capped by the source.** The file is natively 1920px wide; the
upscale to 3000px added no real detail. The only genuine fix is a larger
original (3000–3800px wide). Same filename, same folder, reload.

---

## Public demo (after the frontend is finished)

A screenshot doesn't prove anything works, so the demo should let a visitor
actually receive a notification, that's what shows the pipeline is real.

- **Demo mode flag**: browsing, previews, seat maps and calendar all live.
  Saving disabled with a banner explaining why.
- **One test notification per IP**, ever. Enough to prove it works, not enough
  to be an open spam relay to arbitrary ntfy topics.
- **Server-side cache** (~10 min per cinema/date) so visitors don't multiply
  load on Finnkino. Ten visitors should cost about what one costs.
- **Rate limit** per IP on the API routes.
- Two instances on the Oracle box: the real one bound to localhost, the demo
  on the public port.
- **DuckDNS** for a free `cinema-alert.duckdns.org`, then Let's Encrypt for
  HTTPS so browsers don't warn.

## Legal position (checked 2026-07-30)

Fine as a personal tool: one user, ~144 requests/day, read-only, no
republishing, no personal data. Their ToS likely bars automated access, which
is a contract matter rather than a criminal one, worst case is a block.

It stops being fine with many users on short intervals. If this ever goes
properly public, email Finnkino first.

## Also outstanding

- **Rename the GitHub repo** to `cinema-alert` (local remote already points
  there): <https://github.com/Sairanyx/finnkino_watch/settings>
- **Oracle Cloud**, signup flagged a mismatch after switching Finland → UK.
  Support ticket sent. If it stays awkward, use a Pi or an old laptop; the
  hosting steps in `deploy/HOSTING.md` work on any Linux box.
- **Schedule it locally** meanwhile:
  ```powershell
  schtasks /create /tn "cinema-alert" /sc minute /mo 10 /f /tr "cmd /c cd /d C:\Users\eddie\dev\finkkino_poller && C:\Users\eddie\AppData\Local\Microsoft\WindowsApps\PythonSoftwareFoundation.Python.3.12_qbz5n2kfra8p0\python.exe -m cinema_alert.watch run >> watch.log 2>&1"
  ```

## Known gaps

- Seat preferences are stored as row/seat labels, so they apply to every
  matching show. Fine for one screen; ambiguous across screens numbered alike.
- No tests. `adjacent_groups` (api.py) and `collapseToRows` (app.js) are the
  most worth covering, both pure functions.
- The local folder is still `finkkino_poller` (typo). Renaming it means closing
  the editor first. Cosmetic.

## Good first changes to do yourself

- `--once` flag for the watchers (single check, print, exit).
- Expose `only_when_sold_out` in the UI, the backend already supports it.
- Write a test for `adjacent_groups`.

## Before showing anyone

Add to the README:

> Built with AI assistance (Claude Code). Architecture, product decisions,
> testing and debugging mine.

The seat-map row-order bug is a good story: the map drew back-to-front because
Vista's internal `rowNumber` runs opposite to the row labels the cinema uses.
Caught by noticing the free Odyssey seats were near the screen in reality but
at the back on screen.
