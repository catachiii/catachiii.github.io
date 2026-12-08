// Wash: the flowing colour behind the top (#sky-masthead) and the foot (#sky-foot) of the page.
//
// For every visit, one of Jin's photographs at the foot of the page is picked at random
// (_includes/places.liquid lists them), its main colours are read from a thumbnail, and a small
// WebGL shader lets those colours flow into one another. The lightness of the colours is fitted to
// the theme, so text stays readable on them: pale tints by day, deep shades at night.
// From page to page of the site the wash carries on as it was (see "The visit" below); a new
// visit, or reloading a page, brings another photograph.
//
// The wash is also the light of the page's glass: every pane takes the colours of its rim and its
// shadow from what is behind it at that moment (see "Glass" below).
//
// Without WebGL, or if the photograph cannot be read, the page keeps the plain CSS washes
// (`is-fallback`, see .sky-wash in _base.scss) and the glass its neutral light.
// prefers-reduced-motion gets a still image.
(function () {
  "use strict";

  const hosts = Array.from(document.querySelectorAll(".sky-wash"));
  if (!hosts.length) return;

  const COLORS = 5; // colours in the wash, and the size of the shader's arrays
  const SCALE = 1 / 3; // the canvas is drawn at a third of its size: there is no detail to lose
  const FRAME = 1000 / 30; // ms between frames
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function fallback() {
    for (const host of hosts) {
      host.classList.add("is-fallback");
      host.style.backgroundImage = ""; // the still of the page before, if there was one
    }
  }

  function theme() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  // Colour ---------------------------------------------------------------------
  // Colours are compared and adjusted in OKLab, where equal steps look equal.
  function toLinear(v) {
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }
  function toOklab(r, g, b) {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  }
  function toGamma(v) {
    return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  }
  function toLinearRgb(L, a, b) {
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.291485548 * b, 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ].map((v) => Math.min(Math.max(v, 0), 1));
  }

  // The photograph ---------------------------------------------------------------
  // A different one from last time, so that a reload always shows a change.
  function pickPhoto() {
    const shots = Array.from(document.querySelectorAll(".places-set:not([aria-hidden]) img[data-zoom-src]"));
    if (!shots.length) return null;
    let last = -1;
    try {
      last = Number(sessionStorage.getItem("wash-photo") || -1);
    } catch (error) {
      // Storage is blocked: any photograph will do.
    }
    let index = Math.floor(Math.random() * shots.length);
    if (shots.length > 1 && index === last) index = (index + 1) % shots.length;
    try {
      sessionStorage.setItem("wash-photo", index);
    } catch (error) {
      // See above.
    }
    // The smallest copy the build makes is plenty for reading colours.
    return shots[index].getAttribute("data-zoom-src").replace(/-\d+\.webp$/, "-480.webp");
  }

  // The main colours of a picture: k-means over a thumbnail. Hue counts for more than lightness
  // (the theme decides the lightness anyway) and vivid pixels for more than grey ones, so a small
  // red bridge in a night skyline still gets a colour of its own.
  function readPalette(image) {
    const W = 48;
    const H = 32;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(image, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;

    const pixels = [];
    for (let i = 0; i < data.length; i += 4) {
      const lab = toOklab(toLinear(data[i] / 255), toLinear(data[i + 1] / 255), toLinear(data[i + 2] / 255));
      pixels.push({ lab, weight: 0.3 + 5 * Math.hypot(lab[1], lab[2]) });
    }
    function distance(p, q) {
      const dL = p[0] - q[0];
      const da = p[1] - q[1];
      const db = p[2] - q[2];
      return 0.2 * dL * dL + da * da + db * db;
    }

    // Start from the pixels furthest apart, then let the centres settle.
    const centres = [pixels[Math.floor(pixels.length / 2)].lab.slice()];
    while (centres.length < COLORS) {
      let best = null;
      let bestScore = -1;
      for (const pixel of pixels) {
        let nearest = Infinity;
        for (const centre of centres) nearest = Math.min(nearest, distance(pixel.lab, centre));
        if (nearest * pixel.weight > bestScore) {
          bestScore = nearest * pixel.weight;
          best = pixel;
        }
      }
      centres.push(best.lab.slice());
    }
    let groups = [];
    for (let round = 0; round < 10; round++) {
      groups = centres.map(() => ({ sum: [0, 0, 0], weight: 0, count: 0 }));
      for (const pixel of pixels) {
        let nearest = 0;
        let nearestDistance = Infinity;
        for (let c = 0; c < centres.length; c++) {
          const d = distance(pixel.lab, centres[c]);
          if (d < nearestDistance) {
            nearestDistance = d;
            nearest = c;
          }
        }
        const group = groups[nearest];
        for (let k = 0; k < 3; k++) group.sum[k] += pixel.lab[k] * pixel.weight;
        group.weight += pixel.weight;
        group.count++;
      }
      groups.forEach((group, c) => {
        if (group.weight > 0) centres[c] = group.sum.map((v) => v / group.weight);
      });
    }
    return centres
      .map((lab, c) => ({ lab, share: groups[c].count / pixels.length }))
      .filter((colour) => colour.share > 0)
      .sort((a, b) => b.share - a.share);
  }

  // A photograph's colour as it is shown: its hue kept, its lightness fitted into the band the
  // theme's text can sit on, its chroma capped so nothing shouts. Returns linear RGB.
  const BANDS = {
    light: { from: 0.8, to: 0.95, chroma: 1.15, cap: 0.13 },
    dark: { from: 0.17, to: 0.44, chroma: 1, cap: 0.12 },
  };
  function shown(lab, band, lift) {
    const L = band.from + (band.to - band.from) * Math.min(Math.max(lab[0], 0), 1);
    const chroma = Math.hypot(lab[1], lab[2]);
    const scale = chroma > 0 ? Math.min(chroma * band.chroma * lift, band.cap) / chroma : 0;
    return toLinearRgb(L, lab[1] * scale, lab[2] * scale);
  }
  // A muted photograph (mist, snow) would leave the page grey: its colours are lifted until the
  // most vivid of them is at least a clear tint.
  function chromaLift(palette) {
    const most = Math.max.apply(
      null,
      palette.map((colour) => Math.hypot(colour.lab[1], colour.lab[2]))
    );
    return most > 0 ? Math.min(Math.max(0.08 / most, 1), 2.4) : 1;
  }

  // The shader -------------------------------------------------------------------
  // Each colour owns a point that wanders; a pixel takes the colours of the points around it,
  // weighted by closeness, in a plane that is itself slowly bent. Big soft fields that flow.
  const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  const FRAGMENT = `
precision highp float;
uniform vec2 uSize;
uniform float uTime;
uniform vec3 uColor[${COLORS}];
uniform vec3 uPoint[${COLORS}]; // xy: where the colour is, z: how much room it takes

void main() {
  vec2 p = gl_FragCoord.xy / uSize.y;
  p += 0.11 * vec2(sin(p.y * 2.7 + uTime * 0.37), sin(p.x * 2.3 - uTime * 0.31));
  p += 0.05 * vec2(sin(p.y * 5.3 - uTime * 0.49 + 1.7), sin(p.x * 4.7 + uTime * 0.43 + 0.6));
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < ${COLORS}; i++) {
    vec2 d = p - uPoint[i].xy;
    d.x *= 0.7; // the fields are wider than tall, like the band they fill
    float w = uPoint[i].z / (pow(dot(d, d), 1.35) + 0.012);
    sum += w * uColor[i];
    total += w;
  }
  gl_FragColor = vec4(pow(sum / total, vec3(1.0 / 2.2)), 1.0);
}`;

  // How much of a wash its mask lets through, from its solid edge (0) to where it has dissolved
  // into the page (1): $wash-fade-stops in _base.scss, to be kept in step with it.
  const FADE = [
    [0, 1],
    [0.22, 1],
    [0.34, 0.92],
    [0.46, 0.74],
    [0.58, 0.5],
    [0.7, 0.27],
    [0.82, 0.1],
    [0.92, 0.02],
    [1, 0],
  ];

  function createWash(host, visit, resumed) {
    const palette = visit.palette;
    const canvas = host.querySelector("canvas");
    const gl = canvas && canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
    if (!gl) return null;

    function shader(type, source) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    }
    const vertex = shader(gl.VERTEX_SHADER, VERTEX);
    const fragment = shader(gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vertex || !fragment) return null;
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const uSize = gl.getUniformLocation(program, "uSize");
    const uTime = gl.getUniformLocation(program, "uTime");
    const uColor = gl.getUniformLocation(program, "uColor");
    const uPoint = gl.getUniformLocation(program, "uPoint");

    // Where each colour wanders: its own column of the band, in a random order, on its own orbit.
    // The paths are drawn by lot once for the visit, for this wash (the one at the top, the one
    // at the foot), and are the same on every page.
    if (!visit.paths[host.id]) {
      const order = palette.map((_, i) => i).sort(() => Math.random() - 0.5);
      visit.paths[host.id] = {
        orbits: palette.map((colour, i) => ({
          column: (order[i] + 0.5) / palette.length,
          row: 0.25 + 0.5 * Math.random(),
          swayX: 0.1 + 0.08 * Math.random(),
          swayY: 0.22 + 0.14 * Math.random(),
          speedX: (2 * Math.PI) / (14 + 10 * Math.random()), // one sway takes 14 to 24 s
          speedY: (2 * Math.PI) / (14 + 10 * Math.random()),
          phaseX: 2 * Math.PI * Math.random(),
          phaseY: 2 * Math.PI * Math.random(),
          room: 0.55 + 1.7 * Math.sqrt(colour.share),
        })),
        offset: 100 * Math.random(), // so the two washes of a page do not move in step
      };
    }
    const orbits = visit.paths[host.id].orbits;
    const offset = visit.paths[host.id].offset;
    // What the shader was last given. It is kept so that `at` can work out the same picture.
    const colours = new Float32Array(3 * COLORS);
    const points = new Float32Array(3 * COLORS);
    let aspect = 1;
    let time = 0;
    let visible = true;
    let liveSince = 0; // when the first frame was drawn; 0 until then
    let lost = false;
    const fromBelow = host.id === "sky-foot"; // which way the mask fades the wash: see _base.scss

    const wash = {
      host,
      get visible() {
        return visible;
      },
      get live() {
        return liveSince > 0 && !lost;
      },
      colours() {
        const band = BANDS[theme()];
        const lift = chromaLift(palette);
        palette.forEach((colour, i) => colours.set(shown(colour.lab, band, lift), 3 * i));
        gl.uniform3fv(uColor, colours);
      },
      // Where the colours are at a time: all the motion there is.
      move(seconds) {
        time = seconds + offset;
        orbits.forEach((orbit, i) => {
          points[3 * i] = aspect * (orbit.column + orbit.swayX * Math.sin(time * orbit.speedX + orbit.phaseX));
          points[3 * i + 1] = orbit.row + orbit.swayY * Math.sin(time * orbit.speedY + orbit.phaseY);
          points[3 * i + 2] = orbit.room;
        });
      },
      draw(seconds) {
        const width = Math.max(Math.ceil(host.clientWidth * SCALE), 16);
        const height = Math.max(Math.ceil(host.clientHeight * SCALE), 16);
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          gl.viewport(0, 0, width, height);
        }
        aspect = width / height;
        wash.move(seconds);
        gl.uniform2f(uSize, width, height);
        gl.uniform1f(uTime, time);
        gl.uniform3fv(uPoint, points);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        if (!liveSince) {
          liveSince = performance.now();
          // The canvas fades in, unless the wash was already there on the page one came from.
          if (resumed) host.classList.add("is-resumed");
          host.classList.add("is-live");
          host.style.backgroundImage = ""; // the still of the page before has done its work
        }
      },
      // The picture as it is now, as a data URL.
      still(seconds) {
        if (lost) return null;
        wash.draw(seconds);
        return canvas.toDataURL("image/webp", 0.8);
      },
      // The colour of the wash at a point of its box (u across, v down, both 0 to 1) at the time
      // it was last moved to: the fragment shader's sum, done here for one pixel. [r, g, b] from
      // 0 to 1, or null while there is nothing on the canvas.
      at(u, v) {
        if (!wash.live) return null;
        const x0 = u * aspect;
        const y0 = 1 - v;
        const x1 = x0 + 0.11 * Math.sin(y0 * 2.7 + time * 0.37);
        const y1 = y0 + 0.11 * Math.sin(x0 * 2.3 - time * 0.31);
        const x = x1 + 0.05 * Math.sin(y1 * 5.3 - time * 0.49 + 1.7);
        const y = y1 + 0.05 * Math.sin(x1 * 4.7 + time * 0.43 + 0.6);
        const sum = [0, 0, 0];
        let total = 0;
        for (let i = 0; i < COLORS; i++) {
          const dx = (x - points[3 * i]) * 0.7;
          const dy = y - points[3 * i + 1];
          const w = points[3 * i + 2] / (Math.pow(dx * dx + dy * dy, 1.35) + 0.012);
          for (let k = 0; k < 3; k++) sum[k] += w * colours[3 * i + k];
          total += w;
        }
        return sum.map((value) => Math.pow(value / total, 1 / 2.2));
      },
      // How much of the wash shows at that height: the mask that dissolves it into the page, and
      // the fade that brings the canvas in.
      shows(v) {
        const along = fromBelow ? 1 - v : v;
        let i = 1;
        while (i < FADE.length - 1 && FADE[i][0] < along) i++;
        const from = FADE[i - 1];
        const to = FADE[i];
        const mask = from[1] + ((to[1] - from[1]) * Math.min(Math.max(along - from[0], 0), to[0] - from[0])) / (to[0] - from[0]);
        return mask * (resumed ? 1 : Math.min((performance.now() - liveSince) / 900, 1));
      },
    };
    wash.colours();

    if (typeof IntersectionObserver === "function") {
      new IntersectionObserver((entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        if (visible) wake();
      }).observe(host);
    }
    canvas.addEventListener("webglcontextlost", function () {
      lost = true;
      host.classList.add("is-fallback");
      host.style.backgroundImage = "";
    });
    return wash;
  }

  // Glass ------------------------------------------------------------------------
  // The panes of glass on the page (the glass mixins in _base.scss) have no colours of their own:
  // they take them from what is behind them. Several times a second every pane on screen is given
  //   - its rim (`--glass-rim-flow`): a hairline that at each point of the pane's edge is a tone
  //     of the colour behind that point, so that where a wash runs behind the pane the line
  //     changes as the wash flows, and on the plain page it is as quiet as the page;
  //   - the colours of its sheen and of its shadow (`--glass-light`, `--glass-shade`), from the
  //     colour behind the pane as a whole.
  const PANES =
    ".places-tile, .cv .card, .profile-glass .profile-image-light, .profile-glass .profile-image-dark, ol.bibliography .abbr figure, ol.bibliography .links a.btn, ol.bibliography .hidden.open, .news-more";
  const GLASS_EVERY = 60; // ms between two looks at the panes
  const GLASS_KEYS = ["--glass-rim-flow", "--glass-light", "--glass-shade"];
  const glassGiven = new WeakMap(); // pane -> what it was last given

  function clamp(value) {
    return Math.min(Math.max(value, 0), 1);
  }
  function smooth(value) {
    return value * value * (3 - 2 * value);
  }

  // A colour from 0 to 1 as its OKLab lightness, its chroma and a function that gives the same
  // hue at another lightness and chroma, as "r, g, b".
  function tones(colour) {
    const lab = toOklab(toLinear(colour[0]), toLinear(colour[1]), toLinear(colour[2]));
    const chroma = Math.hypot(lab[1], lab[2]);
    return {
      lightness: lab[0],
      chroma,
      tone(L, c) {
        const scale = chroma > 1e-4 ? c / chroma : 0;
        return toLinearRgb(L, lab[1] * scale, lab[2] * scale)
          .map((value) => Math.round(255 * toGamma(value)))
          .join(", ");
      },
    };
  }

  // The page's own colour, as [r, g, b] from 0 to 1.
  const probe = document.createElement("canvas").getContext("2d");
  function pageColour() {
    const value = getComputedStyle(document.documentElement).getPropertyValue("--global-bg-color").trim();
    probe.fillStyle = "#ffffff";
    probe.fillStyle = value; // comes back as #rrggbb, however it was written
    const hex = /^#([0-9a-f]{6})$/i.exec(probe.fillStyle);
    const number = hex ? parseInt(hex[1], 16) : 0xffffff;
    return [(number >> 16) / 255, ((number >> 8) & 255) / 255, (number & 255) / 255];
  }

  // The colour behind a point of the window, as it is on screen: the page's, and over it as much
  // of a wash as shows there.
  function behind(x, y, fields, page) {
    let colour = page;
    for (const field of fields) {
      const box = field.box;
      if (!box.height || x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
      const v = (y - box.top) / box.height;
      const wash = field.wash.at((x - box.left) / box.width, v);
      if (!wash) continue;
      const share = field.wash.shows(v);
      colour = colour.map((value, k) => value + (wash[k] - value) * share);
    }
    return colour;
  }

  // The rim of a pane: conic gradients around its middle, with a stop for every one of a ring of
  // points on its edge, clockwise from the middle of the top. Each point takes the colour behind
  // it (from just outside the pane, as an edge of glass gathers it). By day the line is that
  // colour a little lighter, fading out down the pane, over a faint deeper tone of it that shows
  // toward the foot: on the white page all but nothing. At night it is a paler tone of the colour,
  // strongest at the top, where light falls on the pane.
  function rimOf(box, fields, page, dark) {
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    const across = 2 * Math.min(Math.max(Math.round(box.width / 80), 2), 10); // even: one point is the middle of the top
    const down = Math.min(Math.max(Math.round(box.height / 40), 2), 20);
    const reach = Math.min(box.height * 0.7, 290); // how far down the light from above reaches
    const ring = [];
    for (let i = 0; i < across / 2; i++) ring.push([cx + (i / across) * box.width, box.top]);
    for (let i = 0; i < down; i++) ring.push([box.right, box.top + (i / down) * box.height]);
    for (let i = 0; i < across; i++) ring.push([box.right - (i / across) * box.width, box.bottom]);
    for (let i = 0; i < down; i++) ring.push([box.left, box.bottom - (i / down) * box.height]);
    for (let i = 0; i < across / 2; i++) ring.push([box.left + (i / across) * box.width, box.top]);

    const light = [];
    const shade = [];
    for (const point of ring) {
      const dx = point[0] - cx;
      const dy = point[1] - cy;
      const out = 24 / Math.hypot(dx, dy); // 24 px outside the pane
      const seen = tones(behind(point[0] + dx * out, point[1] + dy * out, fields, page));
      const above = 1 - smooth(clamp((point[1] - box.top) / reach)); // 1 on the top edge, 0 below the reach of the light
      let angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
      if (angle < 0) angle += 360;
      const at = ") " + angle.toFixed(1) + "deg";
      if (dark) {
        light.push(
          "rgba(" +
            seen.tone(Math.min(0.6 + 0.6 * seen.lightness, 0.92), Math.min(seen.chroma * 1.6, 0.1)) +
            ", " +
            (0.08 + 0.57 * above).toFixed(3) +
            at
        );
      } else {
        light.push(
          "rgba(" + seen.tone(Math.min(seen.lightness + 0.07, 1), Math.min(seen.chroma * 1.2, 0.06)) + ", " + (0.85 * above).toFixed(3) + at
        );
        shade.push("rgba(" + seen.tone(0.62, Math.min(seen.chroma * 1.6, 0.07)) + ", " + (0.2 * (1 - above) * (1 - above)).toFixed(3) + at);
      }
    }
    return [light, shade]
      .filter((stops) => stops.length)
      .map((stops) => "conic-gradient(" + stops.join(", ") + ", " + stops[0].replace(/ [\d.]+deg$/, " 360deg") + ")") // round to where it began
      .join(", ");
  }

  // The light a pane catches on its face and the shade it casts, from the colour behind the
  // middle of the pane (or behind its upper part, if it is a tall one): the hue is kept and the
  // lightness set. By day the light is all but white and the shade a deep tone of the colour. At
  // night the light is a pale tone of it, brighter over a brighter wash, and shadows are black.
  // Each as "r, g, b", the form the mixins take.
  function faceOf(box, fields, page, dark) {
    const seen = tones(behind(box.left + box.width / 2, box.top + Math.min(box.height / 2, 120), fields, page));
    if (dark) return { light: seen.tone(0.78 + 0.4 * seen.lightness, Math.min(seen.chroma * 1.3, 0.08)), shade: "0, 0, 0" };
    return { light: seen.tone(1 - 0.1 * (1 - seen.lightness), seen.chroma * 0.3), shade: seen.tone(0.4, Math.min(seen.chroma * 1.5, 0.075)) };
  }

  function lightGlass(afresh) {
    const dark = theme() === "dark";
    const page = pageColour();
    if (!reducedMotion.matches) for (const wash of washes) wash.move(clock());
    const fields = washes.map((wash) => ({ wash, box: wash.host.getBoundingClientRect() }));
    for (const pane of document.querySelectorAll(PANES)) {
      const box = pane.getBoundingClientRect();
      // Only the panes on screen (or about to be): the others are lit when they come. Until then
      // they keep what they had, except across a change of theme (`afresh`), when they go back to
      // the plain light of the new theme.
      if (!box.width || box.bottom < -200 || box.top > window.innerHeight + 200 || box.right < 0 || box.left > window.innerWidth) {
        if (afresh && glassGiven.has(pane)) {
          glassGiven.delete(pane);
          for (const key of GLASS_KEYS) pane.style.removeProperty(key);
        }
        continue;
      }
      const face = faceOf(box, fields, page, dark);
      const given = [rimOf(box, fields, page, dark), face.light, face.shade];
      const before = glassGiven.get(pane) || [];
      given.forEach(function (value, i) {
        if (value !== before[i]) pane.style.setProperty(GLASS_KEYS[i], value);
      });
      glassGiven.set(pane, given);
    }
  }

  // Running ----------------------------------------------------------------------
  let washes = [];
  let frameId = 0;
  let lastFrame = 0;
  let glassTimer = 0;

  // The glass is looked at for as long as a wash is on screen (its colours flow, and the
  // photographs move over it, also by hand when nothing else moves), and once more whenever
  // something else may have changed what is behind a pane.
  function glassTick() {
    glassTimer = 0;
    lightGlass();
    if (!document.hidden && washes.some((wash) => wash.visible)) glassTimer = setTimeout(glassTick, GLASS_EVERY);
  }
  function wakeGlass() {
    if (!glassTimer && washes.length) glassTimer = setTimeout(glassTick, GLASS_EVERY);
  }

  function frame(now) {
    frameId = 0;
    const visible = washes.filter((wash) => wash.visible);
    if (now - lastFrame >= FRAME - 1) {
      lastFrame = now;
      for (const wash of visible) wash.draw(clock());
    }
    // At rest (nothing on screen, or no motion wanted) nothing is drawn.
    if (visible.length && !reducedMotion.matches) frameId = requestAnimationFrame(frame);
  }
  function wake() {
    if (!frameId && washes.length) frameId = requestAnimationFrame(frame);
    wakeGlass();
  }

  // The visit ---------------------------------------------------------------------
  // What is drawn is settled once for a visit and kept from page to page (sessionStorage): the
  // photograph's colours, the paths they wander on and the moment it all began. Following a link
  // to another page of the site, the wash is at once where it would have been by now. A new
  // visit starts afresh, and so does reloading a page.
  // Leaving a page, each wash also leaves a still of itself (STILL), which the next page shows
  // from its first paint until this script has drawn (the inline script in _includes/wash.liquid).
  const KEEP = "wash";
  const STILL = "wash-still";
  let visit = null;

  function recall() {
    try {
      const entry = performance.getEntriesByType("navigation")[0];
      if (entry && entry.type === "reload") return null;
      const kept = JSON.parse(sessionStorage.getItem(KEEP));
      return kept && Array.isArray(kept.palette) && kept.palette.length === COLORS && kept.paths && kept.started <= Date.now() ? kept : null;
    } catch (error) {
      return null; // storage is blocked, or what it holds cannot be read: a new visit
    }
  }
  // Seconds since the visit began. Without motion the clock stands still, so every page shows
  // the same picture.
  function clock() {
    return reducedMotion.matches ? 0 : (Date.now() - visit.started) / 1000;
  }

  function start(resumed) {
    for (const host of hosts) {
      const wash = createWash(host, visit, resumed);
      if (wash) washes.push(wash);
      else host.classList.add("is-fallback");
    }
    if (!washes.length) return;
    try {
      sessionStorage.setItem(KEEP, JSON.stringify(visit));
    } catch (error) {
      // Storage is blocked: the next page starts afresh.
    }
    wake();

    new MutationObserver(function () {
      for (const wash of washes) wash.colours();
      lightGlass(true); // at once, so that the glass changes theme with the page
      lastFrame = 0;
      wake();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    window.addEventListener("resize", wake);
    window.addEventListener("scroll", wakeGlass, { passive: true });
    window.addEventListener("load", wakeGlass);
    window.addEventListener("pageshow", wake); // back from the browser's page cache
    window.addEventListener("pagehide", function () {
      try {
        const stills = { theme: theme() };
        for (const wash of washes) stills[wash.host.id] = wash.still(clock());
        sessionStorage.setItem(STILL, JSON.stringify(stills));
      } catch (error) {
        // No still: the next page shows its wash a moment after its text.
      }
    });
    document.addEventListener("visibilitychange", wakeGlass);
    // A pane may have opened or closed (an abstract under a publication).
    document.addEventListener("click", wakeGlass);
    document.addEventListener("transitionend", wakeGlass);
    reducedMotion.addEventListener("change", wake);
  }

  visit = recall();
  if (visit) return start(true);

  const source = pickPhoto();
  if (!source) return fallback();
  const image = new Image();
  image.decoding = "async";
  image.onerror = fallback;
  image.onload = function () {
    let palette;
    try {
      palette = readPalette(image);
    } catch (error) {
      return fallback();
    }
    if (!palette.length) return fallback();
    // A picture of few colours repeats them to fill the shader's slots.
    for (let i = 0; palette.length < COLORS; i++) palette.push({ lab: palette[i].lab, share: palette[i].share / 2 });
    visit = { palette, paths: {}, started: Date.now() };
    start(false);
  };
  image.src = source;
})();
