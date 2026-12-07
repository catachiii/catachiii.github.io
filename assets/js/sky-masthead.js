// Sky masthead: one sun behind the top of every page (see sky.js for the
// renderer). The light theme is a hazy morning, the dark theme is dusk, and the
// sun sits above the portrait on the about page, at the same spot elsewhere.
//
// Every light parameter (exposure, flare, glare, sun elevation, ...) runs
// through a critically damped spring, so the light never snaps:
//   - page load   the sun rises into place (once per visit, not on every page)
//   - theme       toggling light/dark plays the day between the two looks
//   - scroll      the sun sinks as the masthead scrolls away
//   - pointer     the lens-flare axis swings toward the cursor
// At rest nothing is redrawn, and prefers-reduced-motion gets a still image.
(function () {
  "use strict";

  const host = document.getElementById("sky-masthead");
  if (!host || !window.SolarisSky) return;
  const canvas = host.querySelector("canvas");

  // Looks ------------------------------------------------------------------
  // The names are Solaris' Sky settings (try values at
  // https://solaris.cuvii.dev/sky/), plus `sunTop`: px from the top of the page
  // to the sun. Both looks must list the same keys.
  const LOOKS = {
    // Hazy morning: a big soft sun in an overexposed, glare-washed sky.
    light: {
      field: 1,
      exposure: 8,
      glare: 2,
      haze: 0.6,
      ozone: 1,
      flare: 0.15,
      flareAngle: -107,
      flareRays: 0.42,
      flareStar: 0.25,
      saturation: 1.4,
      sunElevation: 12,
      sunScale: 0.2,
      sunTop: 150,
    },
    // Dusk: a small sharp sun and its lens flare on a dark indigo plate. The lower the sun, the
    // bigger and brighter the dome of glow above it, which sits right behind the nav links: at 8
    // degrees (with the scrim in _base.scss) they stay readable.
    dark: {
      field: 0,
      exposure: 1.7,
      glare: 0.5,
      haze: 0.55,
      ozone: 0.69,
      flare: 0.35,
      flareAngle: -107,
      flareRays: 0.42,
      flareStar: 0.25,
      saturation: 0.9,
      sunElevation: 8,
      sunScale: 0.02,
      sunTop: 150,
    },
  };
  // What scrolling the masthead fully away adds to the current look.
  const SCROLL = { sunElevation: -4, sunTop: 70, exposure: -0.25 /* fraction */ };
  // Where the sun starts from when the page loads.
  const RISE = { sunElevation: -3, sunTop: 60, exposure: -0.5 /* fraction */ };

  const FRAME = 460; // CSS px that sunScale is measured against: fixes the field of view on every screen
  const STIFFNESS = 3.2; // spring frequency in rad/s; a change settles in about 2 s
  const POINTER_STIFFNESS = 3.6;
  // The brightness leads the rest of a change. On a theme switch the page's text flips within
  // 0.4 s, and this keeps it from sitting on a sky that is still lit for the other theme.
  const LEAD = { exposure: 1.9, glare: 1.9 };
  const KEYS = Object.keys(LOOKS.light);

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

  function theme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  // The sun sits above the portrait while it floats beside the text. Pages without a portrait
  // put it where the portrait would be (the right 30% of the content column, see .profile in
  // _base.scss), so the sun does not jump when moving from page to page.
  function sunLeft() {
    const bounds = host.getBoundingClientRect();
    if (bounds.width <= 0) return 0.72;
    const portrait = document.querySelector(".profile");
    if (portrait) {
      const rect = portrait.getBoundingClientRect();
      if (rect.width > 0 && rect.width < bounds.width * 0.6) return (rect.left + rect.width / 2 - bounds.left) / bounds.width;
      return 0.72;
    }
    const column = document.querySelector('.container[role="main"]');
    if (column && bounds.width >= 576) {
      const rect = column.getBoundingClientRect();
      const padding = parseFloat(getComputedStyle(column).paddingRight) || 0;
      const inner = rect.width - 2 * padding;
      if (inner > 0) return (rect.right - padding - inner * 0.15 - bounds.left) / bounds.width;
    }
    return 0.72;
  }

  let scrollProgress = 0;
  let pointerAngle = null; // degrees, y up; null while the pointer is away
  // The sunrise plays on the first page of a visit; later pages open with the sun already up.
  const RISEN_KEY = "sky-risen";
  function hasRisen() {
    try {
      return sessionStorage.getItem(RISEN_KEY) === "1";
    } catch (error) {
      return false;
    }
  }
  let riseAmount = reducedMotion.matches || hasRisen() ? 0 : 1; // 1 at load, released to 0 on the first frame

  function target() {
    const look = LOOKS[theme()];
    const goal = {};
    for (const key of KEYS) goal[key] = look[key];
    goal.sunElevation += SCROLL.sunElevation * scrollProgress + RISE.sunElevation * riseAmount;
    goal.sunTop += SCROLL.sunTop * scrollProgress + RISE.sunTop * riseAmount;
    goal.exposure *= (1 + SCROLL.exposure * scrollProgress) * (1 + RISE.exposure * riseAmount);
    if (pointerAngle !== null) goal.flareAngle = pointerAngle;
    return goal;
  }

  // Springs ----------------------------------------------------------------
  const value = target();
  const velocity = {};
  for (const key of KEYS) velocity[key] = 0;

  function wrapDegrees(angle) {
    return ((((angle + 180) % 360) + 360) % 360) - 180;
  }

  function settings() {
    const height = host.getBoundingClientRect().height || 1;
    const out = { sunX: sunLeft(), sunY: value.sunTop / height, frame: FRAME, seeingAmount: 0 };
    for (const key of KEYS) if (key !== "sunTop") out[key] = value[key];
    out.flareAngle = wrapDegrees(value.flareAngle);
    return out;
  }

  const sky = window.SolarisSky.create(canvas, {
    settings: settings(),
    stillGrain: true,
    onFirstFrame() {
      // Only now does the page commit to the sky (see #sky-masthead in _base.scss).
      document.body.classList.add("has-sky");
      riseAmount = 0;
      try {
        sessionStorage.setItem(RISEN_KEY, "1");
      } catch (error) {
        // Storage is blocked: the sunrise simply plays on every page.
      }
      wake();
    },
  });
  if (!sky) return; // no WebGL2: the page keeps its plain background

  let frameId = 0;
  let last = 0;
  let visible = true;

  function step(now) {
    frameId = 0;
    const dt = Math.min(Math.max((now - last) / 1000, 0), 0.05);
    last = now;
    const goal = target();
    let moving = false;
    for (const key of KEYS) {
      // The flare axis takes the short way round.
      const delta = key === "flareAngle" ? wrapDegrees(goal[key] - value[key]) : goal[key] - value[key];
      if (reducedMotion.matches) {
        value[key] += delta;
        velocity[key] = 0;
        continue;
      }
      // Critically damped spring, semi-implicit Euler.
      const w = key === "flareAngle" ? POINTER_STIFFNESS : STIFFNESS * (LEAD[key] || 1);
      velocity[key] += (w * w * delta - 2 * w * velocity[key]) * dt;
      value[key] += velocity[key] * dt;
      const scale = 1e-3 * Math.max(Math.abs(goal[key]), 1);
      if (Math.abs(delta) > scale || Math.abs(velocity[key]) > scale) {
        moving = true;
      } else {
        value[key] = key === "flareAngle" ? value[key] + delta : goal[key];
        velocity[key] = 0;
      }
    }
    sky.set(settings());
    if (moving && visible) frameId = requestAnimationFrame(step);
  }

  function wake() {
    if (frameId || !visible) return;
    last = performance.now();
    frameId = requestAnimationFrame(step);
  }

  // Drivers ----------------------------------------------------------------
  new MutationObserver(wake).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  function onScroll() {
    const height = host.getBoundingClientRect().height || 1;
    scrollProgress = Math.min(Math.max(window.scrollY / height, 0), 1);
    // The navbar is see-through over the sky and solid once content slides under it.
    document.body.classList.toggle("sky-scrolled", window.scrollY > 8);
    wake();
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  function onPointerMove(event) {
    if (!visible || !finePointer.matches || reducedMotion.matches) return;
    const bounds = host.getBoundingClientRect();
    const dx = event.clientX - (bounds.left + sunLeft() * bounds.width);
    const dy = bounds.top + value.sunTop - event.clientY; // y up
    if (dx * dx + dy * dy < 24 * 24) return; // no direction to speak of on top of the sun
    pointerAngle = (Math.atan2(dy, dx) * 180) / Math.PI;
    wake();
  }
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  document.documentElement.addEventListener("pointerleave", function () {
    pointerAngle = null;
    wake();
  });

  window.addEventListener("resize", wake);
  reducedMotion.addEventListener("change", wake);

  if (typeof IntersectionObserver === "function") {
    new IntersectionObserver(function (entries) {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) wake();
    }).observe(host);
  }
})();
