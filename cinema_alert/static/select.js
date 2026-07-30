/* Custom dropdowns.
 *
 * The list a native <select> opens is drawn by the operating system, so its
 * blue highlight and square corners cannot be styled by CSS at all. The only
 * way to theme it is to draw our own list.
 *
 * The real <select> stays in the DOM and remains the single source of truth —
 * every `sel.value`, `sel.innerHTML = ...` and `change` listener elsewhere in
 * app.js keeps working untouched. We only replace what's *visible*, and watch
 * the select for changes so the two never drift apart.
 */

(function () {
  const openCards = new Set();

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
      openCards.add(close);
      // Flip above the button if there isn't room below.
      const r = btn.getBoundingClientRect();
      wrap.classList.toggle("up", window.innerHeight - r.bottom < 240);
      const active = list.querySelector(".sel-item.on");
      if (active) active.scrollIntoView({ block: "nearest" });
    }

    function close() {
      wrap.classList.remove("open", "up");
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

  function enhanceAll() {
    document.querySelectorAll("select").forEach(enhance);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", enhanceAll);
  } else {
    enhanceAll();
  }

  // app.js may add selects later; re-run when the DOM settles.
  window.addEventListener("load", enhanceAll);
})();
