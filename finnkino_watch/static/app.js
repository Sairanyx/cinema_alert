/* finnkino-watch UI.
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

// ---------------- load cinemas ----------------

async function loadCinemas() {
  const sel = $("cinema");
  try {
    const list = await api("/api/cinemas");
    sel.innerHTML = "";
    list.forEach((c) => {
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = c.name;
      if (/itis/i.test(c.name)) o.selected = true;
      sel.appendChild(o);
    });
    await loadScreens();
  } catch (e) {
    sel.innerHTML = `<option>Couldn't load cinemas</option>`;
    setStatus(e.message, true);
  }
}

async function loadScreens() {
  const sel = $("screen");
  const site = $("cinema").value;
  if (!site) return;
  sel.innerHTML = `<option value="">Loading…</option>`;
  try {
    const screens = await api(`/api/screens?site=${encodeURIComponent(site)}`);
    sel.innerHTML = `<option value="">Any screen</option>`;
    screens.forEach((s) => {
      const o = document.createElement("option");
      o.value = s;
      o.textContent = s;
      sel.appendChild(o);
    });
  } catch {
    sel.innerHTML = `<option value="">Any screen</option>`;
  }
}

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
  const screen = $("screen").value;
  const title = $("title").value.trim();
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
    w.scan_days = parseInt(win, 10);
  }
  return w;
}

function buildPayload() {
  const watch = buildWatch();
  const topic = $("topic").value.trim();
  const notify = topic ? { ntfy: { topic, priority: "high", tags: "clapper" } } : {};

  const payload = { watches: [watch], notify, shows: [] };

  if ($("watchSeats").checked) {
    const seatWatch = { ...watch };
    seatWatch.seats_needed = parseInt($("seatsNeeded").value, 10);
    seatWatch.together = $("together").value === "true";
    const acc = $("accessible").value;
    if (acc !== "exclude") seatWatch.accessible = acc;

    const prefs = {};
    if (chosenRows.size) prefs.rows = [...chosenRows];
    if (chosenSeats.size) {
      // If a whole row is selected, store it as a row rather than listing
      // every seat — keeps the config readable and survives seat renumbering.
      const rows = collapseToRows();
      if (rows.rows.length) prefs.rows = [...new Set([...(prefs.rows || []), ...rows.rows])];
      if (rows.seats.length) prefs.seats = rows.seats;
    }
    // Everything selected is the same as no preference at all.
    if (!isEverythingSelected() && Object.keys(prefs).length) {
      seatWatch.preferred_seats = prefs;
    }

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

$("cinema").addEventListener("change", loadScreens);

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

$("previewBtn").addEventListener("click", async () => {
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
  const btn = $("saveBtn");
  btn.disabled = true;
  setStatus("Saving…");
  try {
    const res = await api("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildPayload()),
    });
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

$("pickBtn").addEventListener("click", async () => {
  const wrap = $("mapWrap");
  if (!wrap.hidden) { wrap.hidden = true; return; }
  wrap.hidden = false;
  await loadMapShows();
});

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
    shows.forEach((s) => {
      const o = document.createElement("option");
      o.value = s.id;
      o.textContent = s.text;
      sel.appendChild(o);
    });
    await drawMap(sel.value);
  } catch (e) {
    sel.innerHTML = `<option value="">Couldn't load shows</option>`;
    // A 404 here almost always means the server is running older code.
    const stale = /404|not found/i.test(e.message);
    setStatus(stale
      ? "The server is running an older version. Stop it (Ctrl+C) and run " +
        "finnkino-web again, then reload this page."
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
  $("mapHint").textContent = rowMode
    ? "Tap a row number to watch that whole row."
    : "Tap the seats you'd be happy with. Leave empty to accept any seat.";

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
        el.className = "seat" + (seat.free ? " free" : "") + (isAcc ? " acc" : "");
        el.title = `Row ${seat.row}, seat ${seat.label}` +
                   (isAcc ? " (wheelchair space)" : "") +
                   (seat.free ? "" : " — taken");
        el.dataset.label = label;
        if (chosenSeats.has(label)) el.classList.add("want");
        if (chosenRows.has(String(seat.row))) el.classList.add("want");
        if (seat.free) el.addEventListener("click", () => toggleSeat(label, el));
        line.appendChild(el);
      }
      box.appendChild(line);
    });
  });

  updatePickSummary();
}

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
    if (w.title_contains?.length) $("title").value = w.title_contains[0];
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
    $("watchSeats").checked = !!s;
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
  await restore();
})();
