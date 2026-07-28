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
    }
  } catch { /* first run, nothing saved yet */ }
}

(async function init() {
  await loadCinemas();
  await restore();
})();
