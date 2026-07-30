"""End-to-end UI tests, driven through a real browser.

These exist because the earlier round of bugs were all visual or interactive:
elements that stayed visible when they should have hidden, clicks swallowed by
an invisible overlay, controls that never rendered. Checking the server with
curl proved nothing about any of that.

Run:  python tests/test_ui.py          (server must be on :8765)
"""

import sys
from playwright.sync_api import sync_playwright

BASE = "http://localhost:8765"
CINEMA = "Itis Helsinki"

passed, failed = [], []


def check(name, got, want):
    if got == want:
        passed.append(name)
    else:
        failed.append(f"{name}: got {got!r}, wanted {want!r}")


def visible(pg, sel):
    el = pg.query_selector(sel)
    return bool(el and el.is_visible())


def pick(pg, select_id, text):
    """Choose an option through the custom dropdown, the way a user does."""
    pg.click(f".sel:has(#{select_id}) .sel-btn")
    pg.wait_for_timeout(200)
    pg.click(f".sel:has(#{select_id}) .sel-item:has-text('{text}')")
    pg.wait_for_timeout(300)


def run(pg):
    errors = []
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errors.append(str(e)))

    # ---------------- first load ----------------
    pg.goto(BASE, wait_until="networkidle")
    check("no dialog on first visit", visible(pg, "#modal"), False)
    check("page is clickable (no overlay)",
          pg.evaluate("""() => {
              const el = document.elementFromPoint(innerWidth/2, 300);
              return !!el && !el.closest('#modal');
          }"""), True)
    check("form starts blank", pg.eval_on_selector("#cinema", "e => e.value"), "")
    check("no days preselected",
          pg.eval_on_selector_all("#days button.on", "e => e.length"), 0)

    # ---------------- new tickets mode ----------------
    check("F1: screen dropdown shown", visible(pg, "#screenWrap"), True)
    check("F1: screen chips hidden", visible(pg, "#screensMulti"), False)
    check("F1: seats card hidden", visible(pg, "#seatsCard"), False)
    check("F1: calendar collapsed", visible(pg, "#calWrap"), False)
    check("F1: calendar link shown", visible(pg, "#calToggle"), True)

    steps = pg.eval_on_selector_all(
        "main .card:not([hidden]) .step", "els => els.map(e => e.textContent)")
    check("F1: steps numbered 1..n", steps, [str(i + 1) for i in range(len(steps))])

    # choosing a cinema populates everything
    pick(pg, "cinema", CINEMA)
    pg.wait_for_timeout(3000)
    check("F1: cinema set", pg.eval_on_selector("#cinema", "e => e.value"), "1162")
    check("F1: marked dirty", pg.evaluate("dirty"), True)
    # /api/window scans 60 days, so it lands a few seconds after the rest.
    try:
        pg.wait_for_function("document.getElementById('windowInfo').innerHTML.trim() !== ''",
                             timeout=15000)
        check("F1: booking window shown", True, True)
    except Exception:
        check("F1: booking window shown", False, True)

    screens = pg.eval_on_selector_all("#screen option", "e => e.length")
    check("F1: screens loaded", screens > 1, True)

    # ---------------- switching warns ----------------
    pg.click('#tabs button[data-tab="cancel"]')
    pg.wait_for_timeout(500)
    check("switch warns when dirty", visible(pg, "#modal"), True)
    pg.click("#modalNo")
    pg.wait_for_timeout(400)
    check("staying keeps mode", pg.evaluate("mode"), "sale")
    check("staying keeps cinema",
          pg.eval_on_selector("#cinema", "e => e.value"), "1162")

    pg.click('#tabs button[data-tab="cancel"]')
    pg.wait_for_timeout(400)
    pg.click("#modalYes")
    pg.wait_for_timeout(1500)
    check("switching changes mode", pg.evaluate("mode"), "cancel")
    check("switching clears form",
          pg.eval_on_selector("#cinema", "e => e.value"), "")

    # ---------------- cancellations mode ----------------
    check("F2: screen dropdown hidden", visible(pg, "#screenWrap"), False)
    check("F2: screen chips shown", visible(pg, "#screensMulti"), True)
    check("F2: seats card shown", visible(pg, "#seatsCard"), True)
    check("F2: calendar open", visible(pg, "#calWrap"), True)
    check("F2: no booking-window box", pg.inner_html("#windowInfo").strip(), "")

    steps = pg.eval_on_selector_all(
        "main .card:not([hidden]) .step", "els => els.map(e => e.textContent)")
    check("F2: steps numbered 1..n", steps, [str(i + 1) for i in range(len(steps))])

    pick(pg, "cinema", CINEMA)
    pg.wait_for_timeout(3500)
    chips = pg.query_selector_all("#screenChips .chip")
    check("F2: chips rendered", len(chips) > 1, True)
    check("F2: calendar has days",
          len(pg.query_selector_all("#calendar .cal-day[data-date]")) > 0, True)

    # tick IMAX and confirm the room list narrows to it
    pg.check("#screenChips input[value='IMAX']")
    pg.wait_for_timeout(3000)
    pg.click("#pickBtn")
    pg.wait_for_timeout(4500)
    rooms = pg.eval_on_selector_all("#mapShow option", "els => els.map(e => e.textContent)")
    check("F2: rooms filtered to IMAX",
          all("IMAX" in r for r in rooms) and len(rooms) > 0, True)
    check("F2: seat map drawn",
          len(pg.query_selector_all("#seatmap .seat:not(.gap)")) > 100, True)

    # a single click selects, and clicking again deselects
    seat = pg.query_selector("#seatmap .seat.free, #seatmap .seat.plain")
    if seat:
        seat.click()
        pg.wait_for_timeout(300)
        check("F2: one click selects a seat", pg.evaluate("chosenSeats.size"), 1)
        seat.click()
        pg.wait_for_timeout(300)
        check("F2: clicking again deselects", pg.evaluate("chosenSeats.size"), 0)

    # dragging across several seats selects the run
    seats = pg.query_selector_all("#seatmap .seat.free, #seatmap .seat.plain")
    if len(seats) >= 3:
        a = seats[0].bounding_box()
        c = seats[2].bounding_box()
        pg.mouse.move(a["x"] + 3, a["y"] + 3)
        pg.mouse.down()
        pg.mouse.move(c["x"] + 3, c["y"] + 3, steps=6)
        pg.mouse.up()
        pg.wait_for_timeout(300)
        check("F2: dragging selects several", pg.evaluate("chosenSeats.size") >= 2, True)
        pg.click("#clearSeats")
        pg.wait_for_timeout(200)
        check("F2: clear wipes selection", pg.evaluate("chosenSeats.size"), 0)

    # the calendar behaves the same way
    day = pg.query_selector("#calendar .cal-day[data-date]")
    if day:
        day.click()
        pg.wait_for_timeout(250)
        check("F2: one click picks a date", pg.evaluate("chosenDates.size"), 1)
        day.click()
        pg.wait_for_timeout(250)
        check("F2: clicking again unpicks", pg.evaluate("chosenDates.size"), 0)

    # ---------------- save flow ----------------
    pg.fill("#topic", "test-topic-abc123")
    pg.click("#saveBtn")
    pg.wait_for_timeout(700)
    check("save asks first", visible(pg, "#modal"), True)
    body = pg.inner_text("#modalBody")
    check("save names the ntfy topic", "test-topic-abc123" in body, True)
    pg.click("#modalNo")
    pg.wait_for_timeout(400)
    check("declining saves nothing", visible(pg, "#banner"), False)

    check("no console errors", errors, [])


with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    try:
        run(page)
    finally:
        browser.close()

print(f"\n{len(passed)} passed, {len(failed)} failed\n")
for f in failed:
    print("  FAIL", f)
sys.exit(1 if failed else 0)
