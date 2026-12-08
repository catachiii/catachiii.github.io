// Wash masthead. Over the wash at the top of a page the navbar is see-through (`has-sky`, a class
// the page's <body> has from the start, see _layouts/default.liquid); this script makes it solid
// again once content scrolls under it (`sky-scrolled`). The wash itself is drawn by wash.js.
(function () {
  "use strict";

  if (!document.getElementById("sky-masthead")) return;

  function onScroll() {
    document.body.classList.toggle("sky-scrolled", window.scrollY > 8);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();
})();

// Places (the photographs at the foot of the page, _includes/places.liquid): the rows drift and can
// be dragged, and a click zooms a picture.
(function () {
  "use strict";

  const places = document.querySelector(".places");
  if (!places) return;

  // Zoom ---------------------------------------------------------------------
  // The pictures get a medium-zoom of their own rather than the site-wide one (zoom.js), because a
  // photograph wants a margin that keeps it clear of the fixed navbar.
  function background() {
    // The page colour, slightly see-through (as in zoom.js).
    return getComputedStyle(document.documentElement).getPropertyValue("--global-bg-color").trim() + "ee";
  }
  if (typeof window.mediumZoom === "function") {
    const zoom = window.mediumZoom(".places-tile img", { margin: 72, background: background() });
    new MutationObserver(() => zoom.update({ background: background() })).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
  }

  // The rows -------------------------------------------------------------------
  // Each row drifts on its own and can be dragged. A row has one speed: while it is held, the
  // pointer sets it; let go, and it coasts, easing back to its drift (or to a stop, while the
  // pointer rests on it or a picture is zoomed). The CSS animation only serves without this script.
  const DRIFT = 22; // px per second
  const EASE = 0.9; // seconds for the speed to settle
  const SLOP = 6; // px a press may move and still be a click
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const rows = Array.from(places.querySelectorAll(".places-row")).map(function (element) {
    const row = {
      element,
      track: element.querySelector(".places-track"),
      set: element.querySelector(".places-set"),
      direction: element.classList.contains("reverse") ? 1 : -1,
      period: 0, // the length of one set of pictures: the row repeats after it
      offset: 0,
      speed: 0,
      hovered: false,
      pointer: null, // the pointer holding the row
      grabX: 0,
      grabOffset: 0,
      lastX: 0,
      lastTime: 0,
      dragged: false,
    };
    element.classList.add("is-driven");

    element.addEventListener("pointerenter", function () {
      row.hovered = true;
    });
    element.addEventListener("pointerleave", function () {
      row.hovered = false;
      wake();
    });
    element.addEventListener("pointerdown", function (event) {
      if (event.button !== 0 || row.pointer !== null) return;
      row.pointer = event.pointerId;
      row.grabX = row.lastX = event.clientX;
      row.grabOffset = row.offset;
      row.lastTime = event.timeStamp;
      row.dragged = false;
      row.speed = 0;
    });
    element.addEventListener("pointermove", function (event) {
      if (event.pointerId !== row.pointer) return;
      if (!row.dragged) {
        if (Math.abs(event.clientX - row.grabX) < SLOP) return;
        // Only now is it a drag: capturing earlier would take the click away from the picture.
        row.dragged = true;
        element.setPointerCapture(event.pointerId);
        element.classList.add("is-dragging");
      }
      row.offset = row.grabOffset + event.clientX - row.grabX;
      const dt = (event.timeStamp - row.lastTime) / 1000;
      if (dt > 0) row.speed = 0.7 * ((event.clientX - row.lastX) / dt) + 0.3 * row.speed;
      row.lastX = event.clientX;
      row.lastTime = event.timeStamp;
      wake();
    });
    function release(event) {
      if (event.pointerId !== row.pointer) return;
      // A pointer held still before it lets go does not fling the row.
      if (event.timeStamp - row.lastTime > 80) row.speed = 0;
      row.pointer = null;
      element.classList.remove("is-dragging");
      wake();
    }
    element.addEventListener("pointerup", release);
    element.addEventListener("pointercancel", release);
    // The click that ends a drag is not a click on a picture.
    element.addEventListener(
      "click",
      function (event) {
        if (!row.dragged) return;
        event.preventDefault();
        event.stopPropagation();
        row.dragged = false;
      },
      true,
    );
    element.addEventListener("dragstart", (event) => event.preventDefault());
    return row;
  });

  let zoomed = false;
  let visible = true;
  let frameId = 0;
  let last = 0;

  function measure() {
    for (const row of rows) {
      const period = row.set.getBoundingClientRect().width;
      // The pictures change size with the window: keep the same one in place.
      if (row.period > 0 && period > 0) row.offset *= period / row.period;
      row.period = period;
    }
  }

  function step(now) {
    frameId = 0;
    const dt = Math.min(Math.max((now - last) / 1000, 0), 0.05);
    last = now;
    let moving = false;
    for (const row of rows) {
      if (row.pointer === null || !row.dragged) {
        const held = row.pointer !== null; // pressed, not yet dragged
        const goal = held || row.hovered || zoomed || reducedMotion.matches ? 0 : row.direction * DRIFT;
        row.speed += (goal - row.speed) * (1 - Math.exp(-dt / EASE));
        if (Math.abs(row.speed - goal) < 0.5) row.speed = goal;
        row.offset += row.speed * dt;
        if (row.speed !== 0) moving = true;
      } else {
        moving = true;
      }
      if (row.period > 0) {
        const x = ((row.offset % row.period) - row.period) % row.period; // always within one set to the left
        row.track.style.transform = "translate3d(" + x.toFixed(2) + "px,0,0)";
      }
    }
    // At rest, or off screen, nothing runs.
    if (moving && visible) frameId = requestAnimationFrame(step);
  }
  function wake() {
    if (frameId || !visible) return;
    last = performance.now();
    frameId = requestAnimationFrame(step);
  }

  measure();
  window.addEventListener("resize", function () {
    measure();
    wake();
  });
  reducedMotion.addEventListener("change", wake);
  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver(function (entries) {
      visible = entries.some((entry) => entry.isIntersecting);
      wake();
    }).observe(places);
  }
  wake();

  // The rows stop while a picture is zoomed, so it returns to where it was taken from.
  // medium-zoom announces opening and closing with events on the picture that do not bubble,
  // hence the capturing listeners.
  places.addEventListener("medium-zoom:open", () => (zoomed = true), true);
  places.addEventListener(
    "medium-zoom:closed",
    function () {
      zoomed = false;
      wake();
    },
    true,
  );
})();
