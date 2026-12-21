/* cinema-alert UI.
 *
 * The browser never talks to Finnkino directly (the browser would block it).
 * It asks our own Python server, which does the real calls.
 */

const $ = (id) => document.getElementById(id);

// ---------------- confirm dialog ----------------
//
// One dialog reused for every question. Returns a promise resolving true/false
// so callers read like `if (await confirmBox(...))`.

function confirmBox({ title, body, yes = "Yes", no = "Cancel", danger = false }) {
  return new Promise((resolve) => {
    const modal = $("modal");
    $("modalTitle").textContent = title;
    $("modalBody").innerHTML = body;
    $("modalYes").textContent = yes;
    $("modalNo").textContent = no;
    $("modalYes").classList.toggle("danger", danger);
    modal.hidden = false;
    requestAnimationFrame(() => modal.classList.add("open"));

    const done = (v) => {
      modal.classList.remove("open");
      setTimeout(() => { modal.hidden = true; }, 160);
      $("modalYes").onclick = $("modalNo").onclick = null;
      document.removeEventListener("keydown", onKey);
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === "Escape") done(false);
      if (e.key === "Enter") done(true);
    };
    $("modalYes").onclick = () => done(true);
    $("modalNo").onclick = () => done(false);
    modal.onclick = (e) => { if (e.target === modal) done(false); };
    document.addEventListener("keydown", onKey);
    $("modalYes").focus();
  });
}

/* Banner across the top after saving, so the result is obvious. */
function showBanner(html, kind = "ok") {
  const b = $("banner");
  b.className = `banner ${kind}`;
  b.innerHTML = html;
  b.hidden = false;
  requestAnimationFrame(() => b.classList.add("show"));
  window.scrollTo({ top: 0, behavior: "smooth" });
  clearTimeout(showBanner._t);
  showBanner._t = setTimeout(() => {
    b.classList.remove("show");
    setTimeout(() => { b.hidden = true; }, 300);
  }, 6000);
}

// ---------------- unsaved-changes tracking ----------------
//
// Switching features wipes the form, so we only warn when there's actually
// something to lose.

let dirty = false;
function markDirty() { dirty = true; }
function markClean() { dirty = false; }

/* Anything the user touches inside the form counts as a change. An allowlist
   of specific controls kept missing cases (custom dropdowns, seats, dates),
   so this covers the whole form and excludes only the things that don't
   represent unsaved work. */
const NOT_DIRTY = "#tabs, .pill, .pill-x, .pill-edit, #previewBtn, #saveBtn, " +
                  "#testBtn, #modal, .modal-actions button";

function maybeDirty(e) {
  const t = e.target;
  if (!t.closest("main")) return;
  if (t.closest(NOT_DIRTY)) return;
  markDirty();
}

document.addEventListener("change", maybeDirty);
document.addEventListener("click", maybeDirty);
document.addEventListener("input", maybeDirty);

async function api(path, opts) {
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

function showNote(text) {
  $("demoNote").textContent = text;
  $("demoNote").hidden = false;
}

// ---------------- load cinemas ----------------

async function loadCinemas() {
  const sel = $("cinema");
  try {
    const list = await api("/api/cinemas");
    // Start with nothing chosen, the user picks, we don't assume.
    sel.innerHTML = `<option value="">Choose a cinema…</option>`;
    list.forEach((c) => {
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = c.name;
      sel.appendChild(o);
    });
  } catch (e) {
    sel.innerHTML = `<option value="">Couldn't load cinemas</option>`;
    showNote(e.message);
  }
}

async function loadScreens() {
  const sel = $("screen");
  const site = $("cinema").value;
  if (!site) {
    sel.innerHTML = `<option value="">Any screen</option>`;
    return;
  }
  const keep = sel.value;
  sel.innerHTML = `<option value="">Loading…</option>`;
  try {
    const screens = await api(`/api/screens?site=${encodeURIComponent(site)}`);
    sel.innerHTML = `<option value="">Any screen</option>`;
    screens.forEach((s) => {
      const o = document.createElement("option");
      o.value = s;
      o.textContent = s;
      if (s === keep) o.selected = true;
      sel.appendChild(o);
    });
  } catch {
    sel.innerHTML = `<option value="">Any screen</option>`;
  }
}

/* Cancellations can cover several screens at once, so that mode gets
   checkbox chips instead of the single-choice dropdown. */
async function loadScreenChips() {
  const box = $("screenChips");
  const site = $("cinema").value;
  if (!box) return;
  if (!site) { box.innerHTML = ""; return; }
  const keep = selectedScreens();
  box.innerHTML = `<span class="subhint">Loading…</span>`;
  try {
    const screens = await api(`/api/screens?site=${encodeURIComponent(site)}`);
    box.innerHTML = screens.map((s) => `
      <label class="chip">
        <input type="checkbox" value="${s}"${keep.includes(s) ? " checked" : ""}>
        <span>${s}</span>
      </label>`).join("");
    box.querySelectorAll("input").forEach((cb) => {
      cb.addEventListener("change", async () => {
        await loadFilms();
        await loadCalendar();
        renderPickedList();
      });
    });
  } catch {
    box.innerHTML = `<span class="subhint">Couldn't load screens.</span>`;
  }
}

function selectedScreens() {
  return [...document.querySelectorAll("#screenChips input:checked")]
    .map((c) => c.value);
}

/* Whichever screen control this mode uses. */
function activeScreens() {
  if (mode === "cancel") return selectedScreens();
  const v = $("screen").value;
  return v ? [v] : [];
}

/* Films currently scheduled at this cinema (and screen, if chosen), so you
   pick from a list instead of guessing the exact title. */
async function loadFilms() {
  const sel = $("film");
  const site = $("cinema").value;
  if (!site) {
    sel.innerHTML = `<option value="">Any film</option>`;
    $("filmHint").textContent = "";
    return;
  }
  const keep = sel.value;
  sel.innerHTML = `<option value="">Loading…</option>`;
  try {
    const screen = activeScreens()[0] || "";
    const q = `/api/films?site=${encodeURIComponent(site)}`
            + (screen ? `&screen=${encodeURIComponent(screen)}` : "");
    const films = await api(q);
    sel.innerHTML = `<option value="">Any film</option>`;
    films.forEach((f) => {
      const o = document.createElement("option");
      o.value = f.title;
      o.textContent = `${f.title}  (${f.count} showing${f.count > 1 ? "s" : ""})`;
      if (f.title === keep) o.selected = true;
      sel.appendChild(o);
    });

    // A short list is usually because a screen is selected, so say how many
    // there are and why, rather than leaving it looking like films are missing.
    const n = films.length;
    $("filmHint").textContent = screen
      ? `${n} film${n === 1 ? "" : "s"} on ${screen}. `
        + `Choose “Any screen” to see everything at this cinema.`
      : `${n} film${n === 1 ? "" : "s"} showing in the next 2 weeks.`;

    loadWindowInfo();
  } catch {
    sel.innerHTML = `<option value="">Any film</option>`;
  }
}

/* Feature 1 is about the FUTURE, so the useful fact isn't how many showings
   exist, it's how far ahead tickets currently go, and therefore where the
   gap starts that you're waiting to be filled. */
async function loadWindowInfo() {
  const box = $("windowInfo");
  if (!box) return;
  if (mode !== "sale") { box.innerHTML = ""; return; }

  const site = $("cinema").value;
  if (!site) { box.innerHTML = ""; return; }

  try {
    const screen = activeScreens()[0] || "";
    const film = $("customFilm").checked ? $("title").value.trim()
                                         : $("film").value.trim();
    let q = `/api/window?site=${encodeURIComponent(site)}`;
    if (screen) q += `&screen=${encodeURIComponent(screen)}`;
    if (film) q += `&film=${encodeURIComponent(film)}`;
    const w = await api(q);

    if (!w.last_on_sale) {
      box.innerHTML = `<span class="wi-none">Nothing on sale yet for this choice.</span>`;
      return;
    }
    const fmt = (iso) => {
      const d = new Date(iso + "T00:00:00");
      return d.toLocaleDateString(undefined,
        { weekday: "short", day: "numeric", month: "short" });
    };
    box.innerHTML = `
      <span class="wi-row"><b>Booking open to</b> ${fmt(w.last_on_sale)}
        <i>(${w.days_ahead} day${w.days_ahead === 1 ? "" : "s"} ahead)</i></span>
      ${w.first_gap ? `<span class="wi-row wi-gap"><b>Nothing yet from</b>
        ${fmt(w.first_gap)} <i>this is what you'll be told about</i></span>` : ""}`;
  } catch {
    box.innerHTML = "";
  }
}

$("customFilm").addEventListener("change", (e) => {
  $("titleWrap").hidden = !e.target.checked;
  $("film").closest("label").hidden = e.target.checked;
  if (!e.target.checked) $("title").value = "";
});

// ---------------- day toggles ----------------

$("days").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (b) b.classList.toggle("on");
});

function selectedDays() {
  return [...document.querySelectorAll("#days button.on")]
    .map((b) => b.dataset.day);
}

// ---------------- calendar ----------------
//
// Same interaction as the seat map: click one, or hold and drag across many.
// Dates with no showings still appear (greyed), for the on-sale watcher those
// empty days are exactly what you're waiting to be filled.

let chosenDates = new Set();     // "2026-08-07"
let dayInfo = new Map();         // date -> {count, sold_out}
let calDragging = false, calDragged = false, calAdding = true;
let calPointerHandled = false;   // mousedown already acted; skip the click

const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
                "August", "September", "October", "November", "December"];

async function loadCalendar() {
  const box = $("calendar");
  const site = $("cinema").value;
  if (!site) {
    box.innerHTML = `<p class="subhint">Pick a cinema to see dates.</p>`;
    return;
  }
  box.innerHTML = `<p class="subhint">Loading dates…</p>`;
  try {
    const screen = activeScreens()[0] || "";
    const film = $("customFilm").checked ? $("title").value.trim()
                                         : $("film").value.trim();
    let q = `/api/dates?site=${encodeURIComponent(site)}&days=42`;
    if (screen) q += `&screen=${encodeURIComponent(screen)}`;
    if (film) q += `&film=${encodeURIComponent(film)}`;
    const days = await api(q);
    dayInfo = new Map(days.map((d) => [d.date, d]));
    drawCalendar(days);
  } catch (e) {
    box.innerHTML = `<p class="subhint">Couldn't load dates: ${e.message}</p>`;
  }
}

function drawCalendar(days) {
  const box = $("calendar");
  box.innerHTML = "";
  if (!days.length) return;

  // Group by month so the grid reads like a real calendar.
  const months = new Map();
  days.forEach((d) => {
    const key = d.date.slice(0, 7);
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(d);
  });

  months.forEach((list, key) => {
    const [y, m] = key.split("-").map(Number);
    const block = document.createElement("div");
    block.className = "cal-month";

    const h = document.createElement("div");
    h.className = "cal-month-name";
    h.textContent = `${MONTHS[m - 1]} ${y}`;
    block.appendChild(h);

    const grid = document.createElement("div");
    grid.className = "cal-grid";

    ["M", "T", "W", "T", "F", "S", "S"].forEach((d) => {
      const el = document.createElement("span");
      el.className = "cal-dow";
      el.textContent = d;
      grid.appendChild(el);
    });

    // Blank cells so the 1st lands on the right weekday (Monday first).
    const first = new Date(list[0].date + "T00:00:00");
    const offset = (first.getDay() + 6) % 7;
    const firstDom = first.getDate();
    for (let i = 0; i < offset + (firstDom - 1); i++) {
      const blank = document.createElement("span");
      blank.className = "cal-day blank";
      grid.appendChild(blank);
    }

    list.forEach((d) => {
      const day = new Date(d.date + "T00:00:00");
      const el = document.createElement("button");
      el.type = "button";
      el.className = "cal-day"
        + (d.count ? "" : " empty")
        + (d.sold_out ? " soldout" : "")
        + (chosenDates.has(d.date) ? " on" : "");
      el.dataset.date = d.date;
      el.textContent = day.getDate();
      el.title = d.count
        ? `${d.count} showing${d.count > 1 ? "s" : ""}`
          + (d.sold_out ? ", all sold out" : "")
        : "nothing on sale yet";

      // mousedown does the selecting so drags work; the click that follows
      // must not toggle the same date straight back off.
      el.addEventListener("click", () => {
        if (!calPointerHandled) toggleDate(d.date);
        calPointerHandled = false;
      });
      el.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        calDragging = true;
        calDragged = false;
        calPointerHandled = true;
        calAdding = !chosenDates.has(d.date);
        applyDateDrag(d.date);
      });
      el.addEventListener("mouseenter", () => {
        if (calDragging) { calDragged = true; applyDateDrag(d.date); }
      });
      grid.appendChild(el);
    });

    block.appendChild(grid);
    box.appendChild(block);
  });

  updateCalSummary();
}

document.addEventListener("mouseup", () => {
  calDragging = false;
});

function applyDateDrag(date) {
  if (calAdding) chosenDates.add(date);
  else chosenDates.delete(date);
  paintCalendar();
}

function toggleDate(date) {
  if (chosenDates.has(date)) chosenDates.delete(date);
  else chosenDates.add(date);
  paintCalendar();
}

function paintCalendar() {
  document.querySelectorAll("#calendar .cal-day[data-date]").forEach((el) => {
    el.classList.toggle("on", chosenDates.has(el.dataset.date));
  });
  updateCalSummary();
}

function updateCalSummary() {
  const n = chosenDates.size;
  const el = $("calSummary");
  el.textContent = n ? `${n} date${n > 1 ? "s" : ""} picked` : "";
  el.className = "cal-sum" + (n ? " ok" : "");
  // Exact dates override the "how far ahead" dropdown, so dim it.
  const w = $("windowWrap");
  if (w) w.style.opacity = n ? ".45" : "1";
}

/* Feature 1 keeps the calendar collapsed behind a link; feature 2 shows it
   open, because there the exact day is the whole point. */
$("calOpen").addEventListener("click", async () => {
  if (needsCinema()) return;
  $("calWrap").hidden = false;
  $("calToggle").hidden = true;
  await loadCalendar();
});

$("calClose").addEventListener("click", () => {
  if (mode === "cancel") return;      // stays open in cancellation mode
  $("calWrap").hidden = true;
  $("calToggle").hidden = false;
});

$("calQuick").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  const what = btn.dataset.cal;
  if (what === "clear") chosenDates.clear();
  if (what === "weekends") {
    dayInfo.forEach((info, date) => {
      const wd = new Date(date + "T00:00:00").getDay();
      if (wd === 0 || wd === 5 || wd === 6) chosenDates.add(date);
    });
  }
  if (what === "withshows") {
    dayInfo.forEach((info, date) => { if (info.count) chosenDates.add(date); });
  }
  paintCalendar();
});

// ---------------- build the config ----------------

function buildWatch() {
  const cinemaSel = $("cinema");
  const cinemaName = cinemaSel.options[cinemaSel.selectedIndex]?.textContent || "";
  // Read the visible text, not just .value, if the list is still loading the
  // value can be blank while a screen is plainly shown as selected.
  const screens = activeScreens();
  const screen = screens[0] || "";
  // Either the picked film, or a typed one for something not yet scheduled.
  const title = $("customFilm").checked
    ? $("title").value.trim()
    : $("film").value.trim();
  const days = selectedDays();
  const win = $("window").value;

  const screenLabel = screens.length > 2
    ? `${screens.length} screens`
    : screens.join(" + ");
  const name = [
    cinemaName.replace(/\s+Helsinki$/, ""),
    screenLabel || null,
    title || null,
  ].filter(Boolean).join(" ") || "My watch";

  const w = { name, cinema: cinemaSel.value };
  if (screens.length) w.screen_contains = screens.map((s) => s.toLowerCase());
  if (title) w.title_contains = [title.toLowerCase()];
  if (days.length && days.length < 7) w.weekdays = days;
  if ($("earliest").value) w.earliest_start = $("earliest").value;
  if ($("latest").value) w.latest_start = $("latest").value;

  if (chosenDates.size) {
    // Exact dates win, the backend ignores weekday/window rules when set.
    w.dates = [...chosenDates].sort();
  } else if (win === "next" || win === "this") {
    w.target_weekend = win;
  } else {
    // Never send NaN/null, the field can be empty or hidden.
    const n = parseInt(win, 10);
    w.scan_days = Number.isFinite(n) ? n : 14;
  }
  return w;
}

/* Seat preferences, or null if you'd take anything. */
function buildPrefs() {
  if (isEverythingSelected()) return null;   // same as no preference
  const prefs = {};
  if (chosenRows.size) prefs.rows = [...chosenRows];
  if (chosenSeats.size) {
    // A fully-selected row is stored as a row, not 30 seat labels.
    const c = collapseToRows();
    if (c.rows.length) prefs.rows = [...new Set([...(prefs.rows || []), ...c.rows])];
    if (c.seats.length) prefs.seats = c.seats;
  }
  return Object.keys(prefs).length ? prefs : null;
}

/* One feature at a time. The server only rewrites that feature's file, so
   saving the on-sale alert can never clobber the cancellation alert. */
function buildPayload() {
  const watch = buildWatch();
  const topic = $("topic").value.trim();
  const notify = topic ? { ntfy: { topic, priority: "high", tags: "clapper" } } : {};

  if (mode === "sale") {
    // No seats here: nothing is on sale yet, so there are none to choose.
    return { feature: "sale", notify, entries: [watch] };
  }

  const seatWatch = { ...watch };
  seatWatch.seats_needed = parseInt($("seatsNeeded").value, 10);
  seatWatch.together = $("together").value === "true";
  const acc = $("accessible").value;
  if (acc !== "exclude") seatWatch.accessible = acc;

  // Seats are stored per screen, since row 6 in IMAX isn't row 6 in LUXE 3.
  stashCurrentScreen();
  const byScreen = {};
  Object.entries(seatsByScreen).forEach(([screen, p]) => {
    const prefs = {};
    if (p.rows.size) prefs.rows = [...p.rows];
    if (p.seats.size) prefs.seats = [...p.seats];
    if (Object.keys(prefs).length) byScreen[screen] = prefs;
  });
  if (Object.keys(byScreen).length) seatWatch.seats_by_screen = byScreen;

  return { feature: "cancel", notify, entries: [seatWatch] };
}

// ---------------- actions ----------------

function setStatus(msg, isError) {
  const el = $("status");
  el.textContent = msg;
  el.className = "status " + (isError ? "err" : "ok");
}

$("cinema").addEventListener("change", async () => {
  await loadScreens();
  // Cancellation mode picks screens with chips, and they're per-cinema.
  if (mode === "cancel") await loadScreenChips();
  await loadFilms();
  await loadCalendar();
});
// Narrowing to a screen changes which films are on offer, and which dates
// have showings.
$("screen").addEventListener("change", async () => {
  await loadFilms();
  await loadCalendar();
});
$("film").addEventListener("change", loadCalendar);

$("dice").addEventListener("click", () => {
  const rand = Math.random().toString(36).slice(2, 10);
  $("topic").value = `finnkino-${rand}`;
});

$("testBtn").addEventListener("click", async () => {
  const topic = $("topic").value.trim();
  const out = $("testResult");
  if (!topic) {
    out.textContent = "Enter a topic first.";
    out.className = "result err";
    return;
  }
  out.textContent = "Sending…";
  out.className = "result";
  try {
    await api("/api/test-notify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notify: { ntfy: { topic } } }),
    });
    out.textContent = "Sent. Check your phone.";
    out.className = "result ok";
  } catch (e) {
    out.textContent = e.message;
    out.className = "result err";
  }
});

/* Nothing is preselected, so check the essentials before acting. */
function needsCinema() {
  if ($("cinema").value) return false;
  setStatus("Pick a cinema first.", true);
  return true;
}

$("previewBtn").addEventListener("click", async () => {
  if (needsCinema()) return;
  const box = $("preview");
  box.innerHTML = "";
  setStatus("Checking what's on sale right now…");
  try {
    const res = await api("/api/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildWatch()),
    });
    if (!res.count) {
      setStatus(
        `No screenings match yet at ${res.cinema}. ` +
        `That's normal if they aren't on sale, you'll be alerted when they are.`
      );
      return;
    }
    setStatus(`${res.count} screening(s) match right now at ${res.cinema}.`);
    res.shows.forEach((s) => {
      const d = document.createElement("div");
      if (s.sold_out) d.className = "full";
      d.textContent = s.text + (s.sold_out ? "  (sold out)" : "");
      box.appendChild(d);
    });
  } catch (e) {
    setStatus(e.message, true);
  }
});

$("saveBtn").addEventListener("click", async () => {
  if (needsCinema()) return;
  const topic = $("topic").value.trim();
  if (!topic) {
    setStatus("Add an ntfy topic so alerts have somewhere to go.", true);
    return;
  }

  // Is there already an alert on this feature? Saving replaces it.
  let existing = null;
  try {
    const cfg = await api("/api/config");
    existing = mode === "sale" ? cfg.watches?.[0] : cfg.shows?.[0];
  } catch { /* nothing saved yet */ }

  const name = MODE_NAMES[mode];
  const ok = await confirmBox({
    title: existing ? `Replace your ${name.toLowerCase()} alert?` : `Save this alert?`,
    body: (existing
        ? `You already have a <b>${name}</b> alert (<i>${existing.name}</i>). `
          + `Saving replaces it, only one alert per feature.<br><br>`
        : "")
      + `Alerts arrive on your phone through the <b>ntfy</b> app, on topic `
      + `<code>${topic}</code>. Make sure you're subscribed to that exact topic, `
      + `or you won't see them.`,
    yes: existing ? "Replace it" : "Save alert",
    no: "Not yet",
    danger: !!existing,
  });
  if (!ok) return;

  const btn = $("saveBtn");
  btn.disabled = true;
  setStatus("Saving…");
  try {
    const res = await api("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildPayload()),
    });
    if (res.demo) {
      setStatus("Looks good! This is the demo, so nothing was saved.");
      return;
    }
    $("savedDir").textContent = res.dir;
    $("nextSteps").hidden = false;

    // Start fresh, exactly as if the page had just loaded, then show the new
    // alert at the top so it's clear it went in.
    resetForm();
    markClean();
    await applyMode();
    showBanner(
      `<b>${MODE_NAMES[mode]} alert saved.</b> `
      + `It's live now, watch for it on your phone.`);
    setStatus("");
  } catch (e) {
    setStatus(e.message, true);
  } finally {
    btn.disabled = false;
  }
});

// ---------------- seat map ----------------
//
// The layout comes straight from Finnkino, so the grid matches the real room:
// true column numbers (so aisles appear as gaps), seat types, and rows ordered
// from the screen backwards.

let chosenSeats = new Set();   // labels like "6-12", for the screen on show
let chosenRows = new Set();    // row labels like "6", for the screen on show
let rowMode = false;
let lastMap = null;            // the layout currently drawn

/* Row 6 in IMAX is a different seat from row 6 in LUXE 3, so picks are stored
   per screen: { "IMAX": {seats:Set, rows:Set}, ... }. chosenSeats/chosenRows
   above are just the working copy for whichever screen is open. */
let seatsByScreen = {};
let currentScreen = "";

function stashCurrentScreen() {
  if (!currentScreen) return;
  if (chosenSeats.size || chosenRows.size) {
    seatsByScreen[currentScreen] = {
      seats: new Set(chosenSeats),
      rows: new Set(chosenRows),
    };
  } else {
    delete seatsByScreen[currentScreen];
  }
}

function loadScreenPicks(screen) {
  currentScreen = screen;
  const saved = seatsByScreen[screen];
  chosenSeats = new Set(saved ? saved.seats : []);
  chosenRows = new Set(saved ? saved.rows : []);
}

/* The running list of what's picked, per screen. */
function renderPickedList() {
  const box = $("pickedList");
  if (!box) return;
  stashCurrentScreen();
  const names = Object.keys(seatsByScreen);
  if (mode !== "cancel" || !names.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = names.map((screen) => {
    const p = seatsByScreen[screen];
    const bits = [];
    if (p.rows.size) bits.push(`rows ${[...p.rows].join(", ")}`);
    if (p.seats.size) bits.push(`${p.seats.size} seat${p.seats.size > 1 ? "s" : ""}`);
    return `<div class="picked-row">
        <b>${screen}</b>
        <span>${bits.join(" + ") || "any seat"}</span>
        <button type="button" class="picked-x" data-screen="${screen}">&times;</button>
      </div>`;
  }).join("");
}

document.addEventListener("click", (e) => {
  const x = e.target.closest(".picked-x");
  if (!x) return;
  const screen = x.dataset.screen;
  delete seatsByScreen[screen];
  if (currentScreen === screen) { chosenSeats.clear(); chosenRows.clear(); paintSelection(); }
  renderPickedList();
  updatePickSummary();
});

/* Two different jobs, so two modes:
 *
 *  "sale", the show isn't bookable yet. Every seat is equally unavailable,
 *             so showing free/taken would be meaningless. The map is just the
 *             room shape, for saying which seats you'd want when it opens.
 *
 *  "cancel", the show is selling. Free/taken is the whole point, and you
 *             usually want to pick seats that are currently TAKEN, because
 *             those are the ones that can be cancelled.
 */
let mode = "sale";

const MODE_NAMES = { sale: "New tickets", cancel: "Cancellations" };

$("tabs").addEventListener("click", async (e) => {
  const btn = e.target.closest("button");
  if (!btn || btn.dataset.tab === mode) return;

  // Switching wipes the form, so warn if there's unsaved work.
  if (dirty) {
    const ok = await confirmBox({
      title: `Switch to ${MODE_NAMES[btn.dataset.tab]}?`,
      body: `You have unsaved settings on <b>${MODE_NAMES[mode]}</b>. `
          + `Switching now clears them and starts ${MODE_NAMES[btn.dataset.tab]} fresh.`
          + `<br><br>Any alert you've already saved keeps running.`,
      yes: "Switch and clear",
      no: "Stay here",
      danger: true,
    });
    if (!ok) return;
  }

  mode = btn.dataset.tab;
  document.querySelectorAll("#tabs button")
    .forEach((b) => b.classList.toggle("on", b === btn));
  await applyMode();
  markClean();
});

async function applyMode() {
  const cancelling = mode === "cancel";

  // Seats only exist for shows that are already selling. In "sale" mode there
  // is literally nothing to pick, so the whole seat card goes away.
  $("seatsCard").hidden = !cancelling;
  $("mapWrap").hidden = true;

  // One screen (a dropdown) for on-sale; several (chips) for cancellations,
  // since one film can run in IMAX and LUXE at the same time.
  $("screenWrap").hidden = cancelling;
  $("screensMulti").hidden = !cancelling;

  /* Dates work differently in each mode:
       sale, nothing is released, so a repeating weekday rule is the norm
                and exact dates hide behind a link.
       cancel, the show exists and you know the day you want, so the
                calendar is open and central. */
  $("calWrap").hidden = !cancelling;
  $("calToggle").hidden = cancelling;
  $("calClose").hidden = cancelling;
  $("calTitle").textContent = cancelling
    ? "Which days should I watch?"
    : "Pick exact dates";
  $("daysHint").textContent = cancelling
    ? "Pick the days below, or use weekdays for a repeating rule."
    : "Tickets aren't out yet, so pick the days you could go.";

  // A future weekend makes no sense for cancellations, only shows already on
  // sale have seats that can free up.
  const winSel = $("window");
  [...winSel.options].forEach((o) => {
    if (o.value === "next" || o.value === "this") o.hidden = cancelling;
  });
  if (cancelling && (winSel.value === "next" || winSel.value === "this")) {
    winSel.value = "14";
  }

  // "Booking open to..." is about future releases, so it belongs to the
  // new-tickets feature only.
  $("windowInfo").innerHTML = "";

  $("saveBtn").textContent = cancelling
    ? "Save cancellation alert"
    : "Save new tickets alert";

  // Each feature is a separate alert with its own saved settings, so switching
  // tabs loads that feature's config rather than carrying the other's over.
  await restore();
  // Chips depend on the cinema, which restore() may have just set or cleared.
  if (cancelling && $("cinema").value) await loadScreenChips();
  // "Booking open to..." belongs to the new-tickets feature, and needs a
  // cinema to report on.
  if (!cancelling && $("cinema").value) loadWindowInfo();
  renderPickedList();
  updateActiveAlerts();
  renumberSteps();
}

/* The Seats card only exists in cancellation mode, so hard-coded numbers
   would skip (1, 2, 3, 5...). Number whatever is actually visible. */
function renumberSteps() {
  let n = 0;
  document.querySelectorAll("main .card").forEach((card) => {
    const step = card.querySelector(".step");
    if (!step) return;
    if (card.hidden) return;
    step.textContent = ++n;
  });
}

$("pickBtn").addEventListener("click", async () => {
  const wrap = $("mapWrap");
  if (!wrap.hidden) { wrap.hidden = true; return; }
  if (needsCinema()) return;
  wrap.hidden = false;
  await refreshMap();
});

async function refreshMap() {
  // Both modes need a real screening to get the room layout from, even the
  // "on sale" mode, which just borrows the room shape and ignores occupancy.
  await loadMapShows();
}

async function loadMapShows() {
  const sel = $("mapShow");
  sel.innerHTML = `<option>Loading…</option>`;
  $("seatmap").innerHTML = "";
  try {
    const shows = await api("/api/matching-shows", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildWatch()),
    });
    if (!shows.length) {
      sel.innerHTML = `<option value="">No shows on sale yet</option>`;
      $("mapHint").textContent =
        "Nothing is bookable yet for these filters, so there's no seat map to " +
        "show. You can still save, seat choices can be added later.";
      return;
    }
    sel.innerHTML = "";
    if (mode === "sale") {
      // We only need the ROOM here, not a screening, the layout is the same
      // whichever showing you look at. Offer one entry per screen so it reads
      // as "which room", not "which date".
      const seen = new Map();
      shows.forEach((s) => {
        const room = (s.text.match(/\[([^|\]]+)/) || [, "Screen"])[1].trim();
        if (!seen.has(room)) seen.set(room, s.id);
      });
      seen.forEach((id, room) => {
        const o = document.createElement("option");
        o.value = id;
        o.textContent = room;
        sel.appendChild(o);
      });
    } else {
      shows.forEach((s) => {
        const o = document.createElement("option");
        o.value = s.id;
        o.textContent = s.text;
        sel.appendChild(o);
      });
    }
    await drawMap(sel.value);
  } catch (e) {
    sel.innerHTML = `<option value="">Couldn't load shows</option>`;
    // A 404 here almost always means the server is running older code.
    const stale = /404|not found/i.test(e.message);
    setStatus(stale
      ? "The server is running an older version. Stop it (Ctrl+C) and run " +
        "cinema-alert-web again, then reload this page."
      : e.message, true);
  }
}

$("mapShow").addEventListener("change", (e) => {
  // Keep what was picked for the room we're leaving before drawing the next.
  stashCurrentScreen();
  renderPickedList();
  drawMap(e.target.value);
});

async function drawMap(showtimeId) {
  const box = $("seatmap");
  if (!showtimeId) return;
  box.innerHTML = `<p class="note">Loading seats…</p>`;
  let data;
  try {
    data = await api(`/api/seatmap?showtime=${encodeURIComponent(showtimeId)}`);
  } catch (e) {
    box.innerHTML = `<p class="note">Couldn't load the seat map: ${e.message}</p>`;
    return;
  }

  lastMap = data;
  box.innerHTML = "";

  const cancelling = mode === "cancel";
  const areaNames = data.areas.map((a) => a.name).join(", ");

  // Switch the working selection to whatever was picked for THIS room.
  const roomName = $("mapShow").options[$("mapShow").selectedIndex]?.textContent
                   || areaNames;
  if (roomName !== currentScreen) loadScreenPicks(roomName);
  const rowCount = data.areas.reduce((n, a) => n + a.rows.length, 0);

  // Wheelchair spaces are counted separately, Finnkino advertises the
  // regular seat count, so showing only the total looks wrong otherwise.
  const acc = data.areas
    .flatMap((a) => a.rows).flatMap((r) => r.seats)
    .filter((s) => /wheelchair/i.test(s.type)).length;
  const seatText = acc
    ? `${data.total - acc} seats + ${acc} wheelchair spaces`
    : `${data.total} seats`;

  $("roomInfo").textContent = cancelling
    ? `${areaNames}, ${seatText}, ${rowCount} rows. ${data.free} free right now.`
    : `${areaNames}, ${seatText}, ${rowCount} rows.`;

  $("mapHint").textContent = rowMode
    ? "Tap a row number to pick that whole row."
    : cancelling
      ? "Tap the seats you want. Taken seats are worth picking too, those are "
        + "the ones that can free up."
      : "Tap or drag across the seats you'd like. Nothing is on sale yet, so "
        + "this is just the shape of the room.";

  // The legend only makes sense when occupancy is shown.
  $("legend").innerHTML = cancelling
    ? `<span><i class="sw free"></i> free</span>
       <span><i class="sw taken"></i> taken</span>
       <span><i class="sw want"></i> you want</span>
       <span><i class="sw acc"></i> wheelchair</span>`
    : `<span><i class="sw plain"></i> seat</span>
       <span><i class="sw want"></i> you want</span>
       <span><i class="sw acc"></i> wheelchair</span>`;

  data.areas.forEach((area) => {
    if (data.areas.length > 1) {
      const h = document.createElement("div");
      h.className = "rowlabel";
      h.style.width = "auto";
      h.style.textAlign = "left";
      h.textContent = area.name;
      box.appendChild(h);
    }

    area.rows.forEach((row) => {
      const line = document.createElement("div");
      line.className = "seatrow";

      const lab = document.createElement("button");
      lab.type = "button";
      lab.className = "rowlabel";
      lab.style.cursor = "pointer";
      lab.textContent = row.label;
      lab.title = `Row ${row.label}`;
      lab.addEventListener("click", () => toggleRow(row.label));
      line.appendChild(lab);

      // Walk every column so aisles show up as blank space.
      const byCol = new Map(row.seats.map((s) => [s.column, s]));
      const maxCol = area.columns || Math.max(...row.seats.map((s) => s.column));
      for (let c = 1; c <= maxCol; c++) {
        const seat = byCol.get(c);
        const el = document.createElement("button");
        el.type = "button";
        if (!seat) {
          el.className = "seat gap";
          el.disabled = true;
          line.appendChild(el);
          continue;
        }
        const isAcc = /wheelchair/i.test(seat.type);
        const label = `${seat.row}-${seat.label}`;

        // In "sale" mode nothing is bookable yet, so green/grey would imply a
        // free/taken split that doesn't exist. Seats stay neutral until picked.
        const state = cancelling ? (seat.free ? " free" : "") : " plain";
        el.className = "seat" + state + (isAcc ? " acc" : "");
        el.title = `Row ${seat.row}, seat ${seat.label}`
                 + (isAcc ? " (wheelchair space)" : "")
                 + (cancelling ? (seat.free ? " (free now)" : " (taken)") : "");
        el.dataset.label = label;
        if (chosenSeats.has(label) || chosenRows.has(String(seat.row))) {
          el.classList.add("want");
        }
        // Every seat is selectable: in cancellation mode the taken ones are
        // precisely what you want to be told about.
        // mousedown already did the selecting (so drags work), so the click
        // that follows must not toggle it straight back off. Touch devices
        // send no mousedown, so those fall through to this handler.
        el.addEventListener("click", () => {
          if (!seatPointerHandled) toggleSeat(label, el);
          seatPointerHandled = false;
        });

        // Drag across seats to select a block. mousedown decides whether the
        // drag adds or removes, so dragging over chosen seats clears them.
        el.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          dragging = true;
          dragged = false;
          seatPointerHandled = true;   // the click after this must not undo it
          dragAdding = !chosenSeats.has(label);
          applyDrag(label, el);
        });
        el.addEventListener("mouseenter", () => {
          if (dragging) { dragged = true; applyDrag(label, el); }
        });
        line.appendChild(el);
      }
      box.appendChild(line);
    });
  });

  fitMap();
  updatePickSummary();
}

/* Shrink the seats so the widest row fits the card, no sideways scrolling. */
function fitMap() {
  const box = $("seatmap");
  if (!lastMap) return;
  const cols = Math.max(...lastMap.areas.map((a) => a.columns || 0), 1);
  const avail = box.clientWidth - 30;           // leave room for row labels
  const gap = 2;
  let size = Math.floor((avail - cols * gap) / cols);
  size = Math.max(6, Math.min(size, 18));       // stay tappable, never huge
  box.style.setProperty("--seat", `${size}px`);
  box.style.setProperty("--gap", `${gap}px`);
}

window.addEventListener("resize", fitMap);

let dragging = false;    // mouse is down inside the map
let dragged = false;     // it moved, so this was a drag rather than a tap
let dragAdding = true;   // this drag is selecting rather than clearing
let seatPointerHandled = false;  // mousedown already acted; skip the click

function applyDrag(label, el) {
  if (rowMode) return;
  if (dragAdding) { chosenSeats.add(label); el.classList.add("want"); }
  else { chosenSeats.delete(label); el.classList.remove("want"); }
  updatePickSummary();
}

/* A drag can end anywhere, so this listens on the whole document.
   `dragged` is deliberately NOT reset here: the click event fires straight
   after mouseup, and mousedown has already made the selection. Clearing the
   flag too early let click toggle the same seat straight back off, so a plain
   click appeared to do nothing. The flag is reset on the next mousedown. */
document.addEventListener("mouseup", () => {
  dragging = false;
});

function toggleSeat(label, el) {
  if (rowMode) return;
  if (chosenSeats.has(label)) { chosenSeats.delete(label); el.classList.remove("want"); }
  else { chosenSeats.add(label); el.classList.add("want"); }
  updatePickSummary();
}

function toggleRow(rowLabel) {
  const r = String(rowLabel);
  if (chosenRows.has(r)) chosenRows.delete(r);
  else chosenRows.add(r);
  paintSelection();
  updatePickSummary();
}

// Quick shortcuts. Selecting seats means "any of these will do", so picking
// everything is the same as having no preference.
document.querySelector(".quickpick").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn || !lastMap) return;

  chosenSeats.clear();
  chosenRows.clear();

  const rows = lastMap.areas.flatMap((a) => a.rows);
  const half = Math.ceil(rows.length / 2);
  let pick = rows;
  if (btn.dataset.pick === "front") pick = rows.slice(0, half);
  else if (btn.dataset.pick === "back") pick = rows.slice(half);
  else if (btn.dataset.pick === "middle") {
    const q = Math.floor(rows.length / 4);
    pick = rows.slice(q, rows.length - q);
  }

  pick.forEach((row) => {
    const seats = row.seats;
    let chosen = seats;
    if (btn.dataset.pick === "middle") {
      // Trim the ends of each row so "middle" means centre seats too.
      const cut = Math.floor(seats.length / 4);
      chosen = seats.slice(cut, seats.length - cut);
    }
    chosen.forEach((s) => {
      if (!/wheelchair/i.test(s.type)) chosenSeats.add(`${s.row}-${s.label}`);
    });
  });

  paintSelection();
  updatePickSummary();
});

/* Turn a big pile of individual seats into rows where a whole row is picked.
   "rows 6,7 + seats 5-3, 5-4" reads far better than 60 seat labels. */
function collapseToRows() {
  const rows = [];
  const seats = new Set(chosenSeats);
  if (!lastMap) return { rows: [], seats: [...seats] };

  lastMap.areas.flatMap((a) => a.rows).forEach((row) => {
    const usable = row.seats.filter((s) => !/wheelchair/i.test(s.type));
    if (!usable.length) return;
    const all = usable.every((s) => seats.has(`${s.row}-${s.label}`));
    if (all) {
      rows.push(String(row.label));
      usable.forEach((s) => seats.delete(`${s.row}-${s.label}`));
    }
  });
  return { rows, seats: [...seats] };
}

function isEverythingSelected() {
  if (!lastMap || !chosenSeats.size) return false;
  const all = lastMap.areas
    .flatMap((a) => a.rows)
    .flatMap((r) => r.seats)
    .filter((s) => !/wheelchair/i.test(s.type));
  return all.length > 0 && all.every((s) => chosenSeats.has(`${s.row}-${s.label}`));
}

function paintSelection() {
  document.querySelectorAll("#seatmap .seat").forEach((el) => {
    const lab = el.dataset.label;
    if (!lab) return;
    const row = lab.slice(0, lab.lastIndexOf("-"));
    el.classList.toggle("want", chosenSeats.has(lab) || chosenRows.has(row));
  });
}

$("clearSeats").addEventListener("click", () => {
  chosenSeats.clear();
  chosenRows.clear();
  document.querySelectorAll("#seatmap .seat.want")
    .forEach((el) => el.classList.remove("want"));
  updatePickSummary();
});

$("pickRows").addEventListener("click", (e) => {
  rowMode = !rowMode;
  e.target.textContent = rowMode ? "Select individual seats" : "Select whole rows instead";
  $("mapHint").textContent = rowMode
    ? "Tap a row number to watch that whole row."
    : "Tap the seats you'd be happy with. Leave empty to accept any seat.";
});

function updatePickSummary() {
  const out = $("pickSummary");
  if (isEverythingSelected()) {
    out.textContent = "Any seat (everything selected)";
    out.className = "result ok";
    return;
  }
  const parts = [];
  if (chosenRows.size) parts.push(`row ${[...chosenRows].join(", ")}`);
  if (chosenSeats.size) parts.push(`${chosenSeats.size} seat${chosenSeats.size > 1 ? "s" : ""}`);
  out.textContent = parts.length ? `Watching ${parts.join(" + ")}` : "Any seat";
  out.className = "result" + (parts.length ? " ok" : "");
}

// ---------------- restore existing config ----------------

/* Clear every field, so switching features never leaves the other one's
   values behind. */
function resetForm() {
  $("cinema").value = "";
  $("screen").innerHTML = `<option value="">Any screen</option>`;
  $("film").innerHTML = `<option value="">Any film</option>`;
  $("filmHint").textContent = "";
  $("customFilm").checked = false;
  $("titleWrap").hidden = true;
  $("film").closest("label").hidden = false;
  $("title").value = "";
  $("earliest").value = "";
  $("latest").value = "";
  $("window").value = "14";
  document.querySelectorAll("#days button").forEach((b) => b.classList.remove("on"));
  chosenDates.clear();
  chosenSeats.clear();
  chosenRows.clear();
  seatsByScreen = {};
  currentScreen = "";
  lastMap = null;
  document.querySelectorAll("#screenChips input").forEach((c) => (c.checked = false));
  $("calendar").innerHTML = `<p class="subhint">Pick a cinema to see dates.</p>`;
  $("seatsNeeded").value = "2";
  $("together").value = "true";
  $("accessible").value = "exclude";
  $("preview").innerHTML = "";
  $("status").textContent = "";
  updateCalSummary();
  updatePickSummary();
}

/* Show which alerts already exist, so it's obvious these are two separate
   things and which of them are live. */
const WEEKDAY_NAMES = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu",
                        fri: "Fri", sat: "Sat", sun: "Sun" };

/* Plain-English summary of a saved alert, for the hover card. */
function describeAlert(w, isCancel) {
  const rows = [];
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  if (w.screen_contains?.length) {
    rows.push(["Screen", w.screen_contains.map(cap).join(", ")]);
  }
  if (w.title_contains?.length) {
    rows.push(["Film", w.title_contains.map(cap).join(", ")]);
  }

  if (w.dates?.length) {
    const ds = w.dates.map((d) => {
      const t = new Date(d + "T00:00:00");
      return `${t.getDate()}.${t.getMonth() + 1}`;
    });
    rows.push(["Dates", ds.length > 5
      ? `${ds.slice(0, 5).join(", ")} +${ds.length - 5} more`
      : ds.join(", ")]);
  } else if (w.weekdays?.length) {
    rows.push(["Days", w.weekdays.map((d) => WEEKDAY_NAMES[d] || d).join(", ")]);
  }

  const time = [];
  if (w.earliest_start) time.push(`After ${w.earliest_start}`);
  if (w.latest_start) time.push(`Before ${w.latest_start}`);
  if (time.length) rows.push(["Starts", time.join(", ")]);

  if (!w.dates?.length) {
    if (w.target_weekend) rows.push(["Window", `${cap(w.target_weekend)} weekend`]);
    else if (w.scan_days) rows.push(["Window", `Next ${w.scan_days} days`]);
  }

  if (isCancel) {
    const seats = `${w.seats_needed || 1} seat${w.seats_needed > 1 ? "s" : ""}`;
    rows.push(["Wants", w.together === false ? seats : `${seats} together`]);
    const p = w.preferred_seats || {};
    if (p.rows?.length) rows.push(["Rows", p.rows.join(", ")]);
    if (p.seats?.length) {
      rows.push(["Seats", p.seats.length > 6
        ? `${p.seats.length} picked` : p.seats.join(", ")]);
    }
  }
  return rows;
}

async function updateActiveAlerts() {
  const box = $("activeAlerts");
  if (!box) return;
  try {
    const cfg = await api("/api/config");
    const made = [];

    const add = (entry, label, isCancel, feature) => {
      const rows = describeAlert(entry, isCancel)
        .map(([k, v]) => `<div class="ac-row"><span>${k}</span><b>${v}</b></div>`)
        .join("");
      made.push(
        `<span class="pill on has-card">${label}
           <button type="button" class="pill-edit" data-feature="${feature}"
                   title="Load this alert into the form">edit</button>
           <button type="button" class="pill-x" data-feature="${feature}"
                   title="Cancel this alert">&times;</button>
           <span class="ac">
             <span class="ac-title">${entry.name || label}</span>
             ${rows}
           </span>
         </span>`);
    };

    if (cfg.watches?.length) add(cfg.watches[0], "New tickets alert", false, "sale");
    if (cfg.shows?.length) add(cfg.shows[0], "Cancellation alert", true, "cancel");

    box.innerHTML = made.length
      ? made.join("")
      : `<span class="pill">No alerts saved yet</span>`;

    // Fallback for browsers without :has(), lift the card so the hover
    // popup isn't painted over by the sections below it.
    const card = $("modeCard");
    box.querySelectorAll(".pill.has-card").forEach((p) => {
      p.addEventListener("mouseenter", () => card.classList.add("lift"));
      p.addEventListener("mouseleave", () => card.classList.remove("lift"));
    });
  } catch {
    box.innerHTML = "";
  }
}

/* Set at startup from the "load your saved settings?" question. When false the
   form stays blank, though the ntfy topic is still filled in, retyping that
   every time would be pointless. */
let restoreOnLoad = false;

async function restore() {
  resetForm();
  try {
    const cfg = await api("/api/config");
    if (cfg.demo) {
      showNote("Demo with sample data. The live Finnkino connection is not "
        + "working now, because Finnkino has changed its website.");
      return;
    }
    // Load only THIS feature's saved settings.
    const w = mode === "sale" ? cfg.watches?.[0] : cfg.shows?.[0];
    const topic = cfg.notify?.ntfy?.topic;
    if (topic) $("topic").value = topic;
    if (!w || !restoreOnLoad) return;

    if (w.cinema) $("cinema").value = w.cinema;
    await loadScreens();
    if (mode === "cancel") await loadScreenChips();

    if (w.screen_contains?.length) {
      const wanted = w.screen_contains.map((s) => s.toLowerCase());
      if (mode === "cancel") {
        document.querySelectorAll("#screenChips input").forEach((cb) => {
          cb.checked = wanted.includes(cb.value.toLowerCase());
        });
      } else {
        [...$("screen").options].forEach((o) => {
          if (o.value.toLowerCase() === wanted[0]) o.selected = true;
        });
      }
    }
    if (w.title_contains?.length) {
      await loadFilms();
      const want = w.title_contains[0].toLowerCase();
      const match = [...$("film").options]
        .find((o) => o.value.toLowerCase() === want);
      if (match) {
        match.selected = true;
      } else {
        // Saved a film that isn't currently scheduled, keep it as free text.
        $("customFilm").checked = true;
        $("titleWrap").hidden = false;
        $("film").closest("label").hidden = true;
        $("title").value = w.title_contains[0];
      }
    }
    if (w.earliest_start) $("earliest").value = w.earliest_start;
    if (w.latest_start) $("latest").value = w.latest_start;

    if (w.weekdays?.length) {
      document.querySelectorAll("#days button").forEach((b) => {
        b.classList.toggle("on", w.weekdays.includes(b.dataset.day));
      });
    }
    if (w.target_weekend) $("window").value = w.target_weekend;
    else if (w.scan_days) $("window").value = String(w.scan_days);

    (w.dates || []).forEach((d) => chosenDates.add(String(d)));
    await loadCalendar();

    // Seat settings only apply to the cancellation feature.
    if (mode === "cancel") {
      if (w.seats_needed) $("seatsNeeded").value = String(w.seats_needed);
      $("together").value = w.together === false ? "false" : "true";
      if (w.accessible) $("accessible").value = w.accessible;

      // Per-screen picks, plus the older single set as a fallback.
      Object.entries(w.seats_by_screen || {}).forEach(([screen, p]) => {
        seatsByScreen[screen] = {
          rows: new Set((p.rows || []).map(String)),
          seats: new Set((p.seats || []).map(String)),
        };
      });
      const p = w.preferred_seats || {};
      (p.rows || []).forEach((r) => chosenRows.add(String(r)));
      (p.seats || []).forEach((x) => chosenSeats.add(String(x)));
      renderPickedList();
      updatePickSummary();
    }
  } catch { /* first run, nothing saved yet */ }
}

/* Turn an alert off. The config file is deleted, so the watcher stops. */
async function cancelAlert(which) {
  const name = MODE_NAMES[which];
  const ok = await confirmBox({
    title: `Cancel your ${name.toLowerCase()} alert?`,
    body: `This stops the alert for good, you'll get no more notifications `
        + `from it. You can always set up a new one.`,
    yes: "Cancel the alert",
    no: "Keep it",
    danger: true,
  });
  if (!ok) return;
  try {
    await api("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feature: which, entries: [] }),
    });
    await updateActiveAlerts();
    showBanner(`<b>${name} alert cancelled.</b> Nothing more will be sent from it.`,
               "warn");
  } catch (e) {
    showBanner(`Couldn't cancel it: ${e.message}`, "err");
  }
}

document.addEventListener("click", async (e) => {
  const x = e.target.closest(".pill-x");
  if (x) { cancelAlert(x.dataset.feature); return; }

  // Load a saved alert back into the form so it can be adjusted.
  const ed = e.target.closest(".pill-edit");
  if (!ed) return;

  if (dirty) {
    const ok = await confirmBox({
      title: "Discard your current settings?",
      body: `Loading the saved alert replaces what you've filled in so far.`,
      yes: "Load it",
      no: "Keep editing",
      danger: true,
    });
    if (!ok) return;
  }

  const feature = ed.dataset.feature;
  if (feature !== mode) {
    mode = feature;
    document.querySelectorAll("#tabs button").forEach((b) =>
      b.classList.toggle("on", b.dataset.tab === feature));
  }
  restoreOnLoad = true;
  await applyMode();
  restoreOnLoad = false;
  markClean();
  $("modeCard").scrollIntoView({ behavior: "smooth", block: "start" });
});

(async function init() {
  await loadCinemas();

  /* First arrival: start blank and ask nothing, a dialog before you've done
     anything is just in the way.
     On a refresh: you've been here already and may have settings worth
     keeping, so ask. sessionStorage survives refreshes but is empty on a
     fresh visit, which is exactly the distinction we need. */
  const firstVisit = !sessionStorage.getItem("seen");
  sessionStorage.setItem("seen", "1");

  restoreOnLoad = false;

  if (!firstVisit) {
    try {
      const cfg = await api("/api/config");
      if (cfg.watches?.length || cfg.shows?.length) {
        restoreOnLoad = await confirmBox({
          title: "Load your saved settings?",
          body: `You have a saved alert. Fill the form with it so you can `
              + `adjust it, or start blank?<br><br>Either way the alert keeps `
              + `running, this only changes what's shown here.`,
          yes: "Fill the form",
          no: "Start blank",
        });
      }
    } catch { /* nothing saved yet */ }
  }

  await applyMode();
  restoreOnLoad = false;
  markClean();
})();
