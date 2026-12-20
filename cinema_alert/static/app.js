/* cinema-alert UI.
 *
 * The browser never talks to Finnkino directly (the browser would block it).
 * It asks our own Python server, which does the real calls.
 */

const $ = (id) => document.getElementById(id);

async function api(path, opts) {
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  return data;
}

function showBanner(text) {
  $("banner").textContent = text;
  $("banner").hidden = false;
}

// ---------------- load cinemas ----------------

async function loadCinemas() {
  const sel = $("cinema");
  try {
    const list = await api("/api/cinemas");
    // Start with nothing chosen — the user picks, we don't assume.
    sel.innerHTML = `<option value="">Choose a cinema…</option>`;
    list.forEach((c) => {
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = c.name;
      sel.appendChild(o);
    });
  } catch (e) {
    sel.innerHTML = `<option value="">Couldn't load cinemas</option>`;
    showBanner(e.message);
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
    const screen = $("screen").value;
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

    // A short list is usually because a screen is selected — say so, otherwise
    // it looks like films are missing.
    const hint = $("filmHint");
    hint.textContent = screen
      ? `${films.length} film${films.length === 1 ? "" : "s"} on ${screen}. `
        + `Choose “Any screen” to see everything at this cinema.`
      : `${films.length} films showing in the next 2 weeks.`;
  } catch {
    sel.innerHTML = `<option value="">Any film</option>`;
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

// ---------------- build the config ----------------

function buildWatch() {
  const cinemaSel = $("cinema");
  const cinemaName = cinemaSel.options[cinemaSel.selectedIndex]?.textContent || "";
  // Read the visible text, not just .value — if the list is still loading the
  // value can be blank while a screen is plainly shown as selected.
  const screenSel = $("screen");
  const screen = screenSel.value
    || (screenSel.selectedIndex > 0
        ? screenSel.options[screenSel.selectedIndex].textContent.trim() : "");
  // Either the picked film, or a typed one for something not yet scheduled.
  const title = $("customFilm").checked
    ? $("title").value.trim()
    : $("film").value.trim();
  const days = selectedDays();
  const win = $("window").value;

  const name = [
    cinemaName.replace(/\s+Helsinki$/, ""),
    screen || null,
    title || null,
  ].filter(Boolean).join(" ") || "My watch";

  const w = { name, cinema: cinemaSel.value };
  if (screen) w.screen_contains = [screen.toLowerCase()];
  if (title) w.title_contains = [title.toLowerCase()];
  if (days.length && days.length < 7) w.weekdays = days;
  if ($("earliest").value) w.earliest_start = $("earliest").value;
  if ($("latest").value) w.latest_start = $("latest").value;

  if (win === "next" || win === "this") {
    w.target_weekend = win;
  } else {
    // Never send NaN/null — the field can be empty or hidden.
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

function buildPayload() {
  const watch = buildWatch();
  const topic = $("topic").value.trim();
  const notify = topic ? { ntfy: { topic, priority: "high", tags: "clapper" } } : {};

  // "sale" writes config.yaml (new screenings), "cancel" writes
  // seatwatch.yaml (freed-up seats). They're separate jobs.
  const payload = { notify, watches: [], shows: [] };

  if (mode === "sale") {
    payload.watches = [watch];
    // Seat preferences are remembered for when it does go on sale.
    if (chosenRows.size || chosenSeats.size) {
      const p = buildPrefs();
      if (p) payload.watches[0].preferred_seats = p;
    }
  } else {
    const seatWatch = { ...watch };
    seatWatch.seats_needed = parseInt($("seatsNeeded").value, 10);
    seatWatch.together = $("together").value === "true";
    const acc = $("accessible").value;
    if (acc !== "exclude") seatWatch.accessible = acc;

    const p = buildPrefs();
    if (p) seatWatch.preferred_seats = p;
    payload.shows = [seatWatch];
  }
  return payload;
}

// ---------------- actions ----------------

function setStatus(msg, isError) {
  const el = $("status");
  el.textContent = msg;
  el.className = "status " + (isError ? "err" : "ok");
}

$("cinema").addEventListener("change", async () => {
  await loadScreens();
  await loadFilms();
});
// Narrowing to a screen changes which films are on offer.
$("screen").addEventListener("change", loadFilms);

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
    out.textContent = "Sent — check your phone.";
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
        `That's normal if they aren't on sale — you'll be alerted when they are.`
      );
      return;
    }
    setStatus(`${res.count} screening(s) match right now at ${res.cinema}.`);
    res.shows.forEach((s) => {
      const d = document.createElement("div");
      if (s.sold_out) d.className = "full";
      d.textContent = s.text + (s.sold_out ? "  — sold out" : "");
      box.appendChild(d);
    });
  } catch (e) {
    setStatus(e.message, true);
  }
});

$("saveBtn").addEventListener("click", async () => {
  if (needsCinema()) return;
  if (!$("topic").value.trim()) {
    setStatus("Add an ntfy topic so alerts have somewhere to go.", true);
    return;
  }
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
    setStatus(`Saved ${res.written.join(" and ")}.`);
    $("savedDir").textContent = res.dir;
    $("nextSteps").hidden = false;
    $("nextSteps").scrollIntoView({ behavior: "smooth", block: "nearest" });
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

let chosenSeats = new Set();   // labels like "6-12"
let chosenRows = new Set();    // row labels like "6"
let rowMode = false;
let lastMap = null;            // the layout currently drawn

/* Two different jobs, so two modes:
 *
 *  "sale"   — the show isn't bookable yet. Every seat is equally unavailable,
 *             so showing free/taken would be meaningless. The map is just the
 *             room shape, for saying which seats you'd want when it opens.
 *
 *  "cancel" — the show is selling. Free/taken is the whole point, and you
 *             usually want to pick seats that are currently TAKEN, because
 *             those are the ones that can be cancelled.
 */
let mode = "sale";

$("tabs").addEventListener("click", (e) => {
  const btn = e.target.closest("button");
  if (!btn) return;
  mode = btn.dataset.tab;
  document.querySelectorAll("#tabs button")
    .forEach((b) => b.classList.toggle("on", b === btn));
  applyMode();
});

function applyMode() {
  const cancelling = mode === "cancel";
  // Both modes need the picker, but they mean different things: which ROOM
  // (on sale) vs which SCREENING (cancellations).
  $("mapShowWrap").hidden = false;
  $("mapShowWrap").childNodes[0].nodeValue =
    cancelling ? "Showing seats for " : "Room ";

  // Both modes need a date range — it decides which shows to watch. In
  // cancellation mode a future weekend makes no sense though, since only
  // shows already on sale have seats to free up.
  const winSel = $("window");
  [...winSel.options].forEach((o) => {
    if (o.value === "next" || o.value === "this") o.hidden = cancelling;
  });
  if (cancelling && (winSel.value === "next" || winSel.value === "this")) {
    winSel.value = "14";
  }

  $("pickBtn").textContent = cancelling
    ? "Choose seats to watch"
    : "Choose where you'd like to sit";
  document.querySelector('[data-pick="all"]').textContent =
    cancelling ? "Select all" : "Anywhere is fine";
  if (!$("mapWrap").hidden) refreshMap();
  updatePickSummary();
}

$("pickBtn").addEventListener("click", async () => {
  const wrap = $("mapWrap");
  if (!wrap.hidden) { wrap.hidden = true; return; }
  if (needsCinema()) return;
  wrap.hidden = false;
  await refreshMap();
});

async function refreshMap() {
  // Both modes need a real screening to get the room layout from — even the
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
        "show. You can still save — seat choices can be added later.";
      return;
    }
    sel.innerHTML = "";
    if (mode === "sale") {
      // We only need the ROOM here, not a screening — the layout is the same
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

$("mapShow").addEventListener("change", (e) => drawMap(e.target.value));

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
  const rowCount = data.areas.reduce((n, a) => n + a.rows.length, 0);

  // Wheelchair spaces are counted separately — Finnkino advertises the
  // regular seat count, so showing only the total looks wrong otherwise.
  const acc = data.areas
    .flatMap((a) => a.rows).flatMap((r) => r.seats)
    .filter((s) => /wheelchair/i.test(s.type)).length;
  const seatText = acc
    ? `${data.total - acc} seats + ${acc} wheelchair spaces`
    : `${data.total} seats`;

  $("roomInfo").textContent = cancelling
    ? `${areaNames} — ${seatText}, ${rowCount} rows. ${data.free} free right now.`
    : `${areaNames} — ${seatText}, ${rowCount} rows.`;

  $("mapHint").textContent = rowMode
    ? "Tap a row number to pick that whole row."
    : cancelling
      ? "Tap the seats you want. Taken seats are worth picking too — those are "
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
                 + (cancelling ? (seat.free ? " — free now" : " — taken") : "");
        el.dataset.label = label;
        if (chosenSeats.has(label) || chosenRows.has(String(seat.row))) {
          el.classList.add("want");
        }
        // Every seat is selectable: in cancellation mode the taken ones are
        // precisely what you want to be told about.
        el.addEventListener("click", () => { if (!dragged) toggleSeat(label, el); });

        // Drag across seats to select a block. mousedown decides whether the
        // drag adds or removes, so dragging over chosen seats clears them.
        el.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          dragging = true;
          dragged = false;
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

/* Shrink the seats so the widest row fits the card — no sideways scrolling. */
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
let dragged = false;     // it moved, so the click that follows isn't a tap
let dragAdding = true;   // this drag is selecting rather than clearing

function applyDrag(label, el) {
  if (rowMode) return;
  if (dragAdding) { chosenSeats.add(label); el.classList.add("want"); }
  else { chosenSeats.delete(label); el.classList.remove("want"); }
  updatePickSummary();
}

// A drag can end anywhere, so listen on the whole document.
document.addEventListener("mouseup", () => {
  dragging = false;
  setTimeout(() => { dragged = false; }, 0);   // let the click fire first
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

async function restore() {
  try {
    const cfg = await api("/api/config");
    if (cfg.demo) {
      showBanner("Demo with sample data. The live Finnkino connection is not "
        + "working now, because Finnkino has changed its website.");
      return;
    }
    const w = cfg.watches?.[0];
    const topic = cfg.notify?.ntfy?.topic;
    if (topic) $("topic").value = topic;
    if (!w) return;

    if (w.cinema) $("cinema").value = w.cinema;
    await loadScreens();
    if (w.screen_contains?.length) {
      const want = w.screen_contains[0].toLowerCase();
      [...$("screen").options].forEach((o) => {
        if (o.value.toLowerCase() === want) o.selected = true;
      });
    }
    if (w.title_contains?.length) {
      await loadFilms();
      const want = w.title_contains[0].toLowerCase();
      const match = [...$("film").options]
        .find((o) => o.value.toLowerCase() === want);
      if (match) {
        match.selected = true;
      } else {
        // Saved a film that isn't currently scheduled — keep it as free text.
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

    const s = cfg.shows?.[0];
    if (s) {
      if (s.seats_needed) $("seatsNeeded").value = String(s.seats_needed);
      $("together").value = s.together === false ? "false" : "true";
      if (s.accessible) $("accessible").value = s.accessible;
      const p = s.preferred_seats || {};
      (p.rows || []).forEach((r) => chosenRows.add(String(r)));
      (p.seats || []).forEach((x) => chosenSeats.add(String(x)));
      updatePickSummary();
    }
  } catch { /* first run, nothing saved yet */ }
}

(async function init() {
  await loadCinemas();
  await loadFilms();
  await restore();
  applyMode();
})();
