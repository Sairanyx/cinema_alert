/* Custom dropdowns.
 *
 * The list a native <select> opens is drawn by the operating system, so its
 * blue highlight and square corners cannot be styled by CSS at all. The only
 * way to theme it is to draw our own list.
 *
 * The real <select> stays in the DOM and remains the single source of truth, * every `sel.value`, `sel.innerHTML = ...` and `change` listener elsewhere in
 * app.js keeps working untouched. We only replace what's *visible*, and watch
 * the select for changes so the two never drift apart.
 */

(function () {
  const openCards = new Set();

  /* A card creates its own stacking context, so an open list can't paint over
     the card below it. Lifting the containing card is what actually works, `:has()` does this in CSS, this is the fallback for browsers without it. */
  function lift(el, on) {
    const card = el.closest && el.closest(".card");
    if (card) card.classList.toggle("lift", on);
  }

  function enhance(sel) {
    if (sel.dataset.enhanced) return;
    sel.dataset.enhanced = "1";

    const wrap = document.createElement("div");
    wrap.className = "sel";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sel-btn";
    btn.setAttribute("aria-haspopup", "listbox");
    btn.innerHTML = `<span class="sel-label"></span><i class="sel-arrow"></i>`;

    const list = document.createElement("div");
    list.className = "sel-list";
    list.setAttribute("role", "listbox");

    // Put the wrapper where the select was, then move the select inside it.
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(btn);
    wrap.appendChild(list);
    wrap.appendChild(sel);

    // The select is visually hidden but still in the accessibility tree, so
    // screen readers would announce every option twice. Hide it from them and
    // let our button carry the label instead.
    sel.setAttribute("aria-hidden", "true");
    sel.setAttribute("tabindex", "-1");

    const labelEl = btn.querySelector(".sel-label");

    const syncLabel = () => {
      const o = sel.options[sel.selectedIndex];
      if (labelEl) labelEl.textContent = o ? o.textContent : "";
      btn.classList.toggle("placeholder", !!o && o.value === "");
      btn.disabled = sel.disabled;
    };

    const buildList = () => {
      list.innerHTML = "";
      [...sel.options].forEach((o, i) => {
        if (o.hidden) return;
        const item = document.createElement("button");
        item.type = "button";
        item.className = "sel-item" + (i === sel.selectedIndex ? " on" : "");
        item.textContent = o.textContent;
        item.setAttribute("role", "option");
        item.addEventListener("click", (ev) => {
          ev.stopPropagation();
          sel.selectedIndex = i;
          // Fire the same event the native select would, so every existing
          // listener in app.js still runs.
          sel.dispatchEvent(new Event("change", { bubbles: true }));
          syncLabel();
          close();
        });
        list.appendChild(item);
      });
    };

    function open() {
      closeAll();
      buildList();
      wrap.classList.add("open");
      lift(wrap, true);
      openCards.add(close);
      // Flip above the button if there isn't room below.
      const r = btn.getBoundingClientRect();
      wrap.classList.toggle("up", window.innerHeight - r.bottom < 240);
      const active = list.querySelector(".sel-item.on");
      if (active) active.scrollIntoView({ block: "nearest" });
    }

    function close() {
      wrap.classList.remove("open", "up");
      lift(wrap, false);
      openCards.delete(close);
    }

    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      wrap.classList.contains("open") ? close() : open();
    });

    btn.addEventListener("keydown", (ev) => {
      if (["Enter", " ", "ArrowDown"].includes(ev.key)) {
        ev.preventDefault();
        open();
      } else if (ev.key === "Escape") {
        close();
      }
    });

    // app.js rewrites options constantly (loading cinemas, films, rooms), so
    // keep the visible label in step with whatever the select now holds.
    new MutationObserver(() => {
      syncLabel();
      if (wrap.classList.contains("open")) buildList();
    }).observe(sel, { childList: true, subtree: true, attributes: true });

    sel.addEventListener("change", syncLabel);
    syncLabel();
  }

  function closeAll() { [...openCards].forEach((fn) => fn()); }
  document.addEventListener("click", closeAll);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAll();
  });

  /* ---------------- time fields ----------------
   *
   * Clicking a native time input opens a panel drawn by the OS, that's the
   * blue hour/minute wheel, and no CSS reaches it. So the real input is
   * hidden and replaced with a button plus our own two-column list.
   */

  function enhanceTime(input) {
    if (input.dataset.enhanced) return;
    input.dataset.enhanced = "1";

    const wrap = document.createElement("div");
    wrap.className = "tp";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tp-btn";
    btn.innerHTML = `<span class="tp-label"></span><i class="tp-icon"></i>`;

    const panel = document.createElement("div");
    panel.className = "tp-panel";

    const hours = document.createElement("div");
    hours.className = "tp-col";
    const mins = document.createElement("div");
    mins.className = "tp-col";
    panel.appendChild(hours);
    panel.appendChild(mins);

    const foot = document.createElement("div");
    foot.className = "tp-foot";
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "tp-clear";
    clear.textContent = "Clear";
    foot.appendChild(clear);
    panel.appendChild(foot);

    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(btn);
    wrap.appendChild(panel);
    wrap.appendChild(input);

    input.setAttribute("aria-hidden", "true");
    input.setAttribute("tabindex", "-1");

    const labelEl = btn.querySelector(".tp-label");
    const pad = (n) => String(n).padStart(2, "0");

    function syncLabel() {
      const v = input.value;
      if (labelEl) labelEl.textContent = v || "--:--";
      btn.classList.toggle("placeholder", !v);
    }

    function setValue(h, m) {
      input.value = `${pad(h)}:${pad(m)}`;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      syncLabel();
      paint();
    }

    function current() {
      const [h, m] = (input.value || "").split(":");
      return { h: h === undefined ? null : Number(h),
               m: m === undefined ? null : Number(m) };
    }

    function paint() {
      const { h, m } = current();
      [...hours.children].forEach((el) => {
        el.classList.toggle("on", Number(el.dataset.h) === h);
      });
      [...mins.children].forEach((el) => {
        el.classList.toggle("on", Number(el.dataset.m) === m);
      });
    }

    // Hours 0-23, minutes in 5-minute steps: cinema times are never 19:07.
    for (let i = 0; i < 24; i++) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tp-item";
      b.dataset.h = i;
      b.textContent = pad(i);
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const { m } = current();
        setValue(i, m === null ? 0 : m);
      });
      hours.appendChild(b);
    }
    for (let i = 0; i < 60; i += 5) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tp-item";
      b.dataset.m = i;
      b.textContent = pad(i);
      b.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const { h } = current();
        setValue(h === null ? 12 : h, i);
        close();
      });
      mins.appendChild(b);
    }

    clear.addEventListener("click", (ev) => {
      ev.stopPropagation();
      input.value = "";
      input.dispatchEvent(new Event("change", { bubbles: true }));
      syncLabel();
      paint();
      close();
    });

    function open() {
      closeAll();
      wrap.classList.add("open");
      lift(wrap, true);
      openCards.add(close);
      paint();
      const sel = hours.querySelector(".on") || hours.children[12];
      if (sel) sel.scrollIntoView({ block: "center" });
      const selM = mins.querySelector(".on");
      if (selM) selM.scrollIntoView({ block: "center" });
    }

    function close() {
      wrap.classList.remove("open");
      lift(wrap, false);
      openCards.delete(close);
    }

    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      wrap.classList.contains("open") ? close() : open();
    });
    panel.addEventListener("click", (ev) => ev.stopPropagation());
    input.addEventListener("change", syncLabel);

    // Restoring a saved config assigns input.value directly, which fires no
    // event. Wrap the property so any assignment also refreshes our label.
    const proto = Object.getPrototypeOf(input);
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) {
      Object.defineProperty(input, "value", {
        configurable: true,
        get() { return desc.get.call(this); },
        set(v) { desc.set.call(this, v); syncLabel(); },
      });
    }

    syncLabel();
  }

  function enhanceAll() {
    document.querySelectorAll("select").forEach(enhance);
    document.querySelectorAll('input[type="time"]').forEach(enhanceTime);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", enhanceAll);
  } else {
    enhanceAll();
  }

  // app.js may add selects later; re-run when the DOM settles.
  window.addEventListener("load", enhanceAll);
})();
