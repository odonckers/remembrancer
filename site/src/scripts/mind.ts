// A head and shoulders drawn in monospace characters, with a network of glowing
// pathways where the brain is. One memory node in it answers the recall demo:
// lit when every listener may know it, dark when one may not.

type State = "recall" | "withhold";

// Read from the canvas's CSS, so media queries can move and quiet the figure:
// --mind-intensity (0 to 1), --mind-anchor (0 left to 1 right), --mind-height (share of the canvas),
// --mind-base (where the shoulders end: a share of the canvas height, or a length in px),
// --mind-flutes (width in px of each reed of the fluted glass over the figure; 0 for none).
interface Options { intensity: number; anchor: number; height: number; base: string; flutes: number }

function readOptions(canvas: HTMLCanvasElement): Options {
  const style = getComputedStyle(canvas);
  const num = (name: string, fallback: number) => parseFloat(style.getPropertyValue(name)) || fallback;
  return {
    intensity: num("--mind-intensity", 1),
    anchor: num("--mind-anchor", 0.7),
    height: num("--mind-height", 0.9),
    base: style.getPropertyValue("--mind-base").trim() || "1",
    flutes: parseFloat(style.getPropertyValue("--mind-flutes")) || 0,
  };
}

interface Node { x: number; y: number; energy: number; memory: boolean }
interface Edge { a: number; b: number; cx: number; cy: number }
interface Pulse { edge: number; forward: boolean; t: number; speed: number }
type RGB = [number, number, number];

const RAMP = " .,:;-=+*#%@";
const FONT_FAMILY = '"Commit Mono", ui-monospace, monospace';

// A profile facing left, in a box one unit tall and 0.82 wide.
const OUTLINE: Array<[number, number]> = [
  [0.5, 0.05], [0.61, 0.06], [0.7, 0.1], [0.76, 0.17], [0.79, 0.26], [0.78, 0.34], [0.75, 0.41],
  [0.71, 0.46], [0.69, 0.52], [0.7, 0.58], [0.75, 0.64], [0.88, 0.7], [0.98, 0.77], [1.02, 0.88],
  [1.04, 1.06], [0.0, 1.06], [0.03, 0.88], [0.1, 0.77], [0.22, 0.7], [0.33, 0.665], [0.39, 0.62],
  [0.41, 0.56], [0.37, 0.535], [0.3, 0.528], [0.286, 0.515], [0.29, 0.5], [0.285, 0.49], [0.276, 0.478],
  [0.282, 0.466], [0.272, 0.458], [0.268, 0.447], [0.272, 0.433], [0.258, 0.427], [0.242, 0.419],
  [0.229, 0.405], [0.243, 0.384], [0.264, 0.352], [0.284, 0.316], [0.273, 0.29],
  [0.278, 0.24], [0.31, 0.16], [0.39, 0.09],
];
// The face, from throat to forehead, gets a thin rim of light so the profile reads crisply.
const FACE = OUTLINE.slice(
  OUTLINE.findIndex(([u, v]) => u === 0.41 && v === 0.56),
  OUTLINE.findIndex(([u, v]) => u === 0.273 && v === 0.29) + 1,
);
const BRAIN = { x: 0.54, y: 0.23, rx: 0.2, ry: 0.14 };
const ASPECT = 0.82;

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Cheap smooth noise: a few sines at odd angles, enough for a rustle.
function rustle(x: number, y: number, t: number) {
  return (
    Math.sin(x * 0.31 + t * 0.9 + Math.sin(y * 0.17 + t * 0.4)) * 0.5 +
    Math.sin(y * 0.23 - t * 0.7 + x * 0.11) * 0.3 +
    Math.sin((x + y) * 0.13 + t * 1.3) * 0.2
  );
}

function resolveColor(probe: HTMLElement, variable: string): RGB {
  probe.style.color = `var(${variable})`;
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = getComputedStyle(probe).color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}

const mix = (a: RGB, b: RGB, t: number): RGB => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];
const css = ([r, g, b]: RGB, a = 1) => `rgb(${r} ${g} ${b} / ${a})`;

export function mountMind(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d")!;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let random = mulberry32(7);

  let state: State = "recall";
  let width = 0, height = 0, cellW = 0, cellH = 0, cols = 0, rows = 0;
  let field = new Float32Array(0);
  let brainCell = new Int16Array(0);
  let brainFalloff = new Float32Array(0);
  let box = { x: 0, y: 0, w: 0, h: 0 };
  let nodes: Node[] = [];
  let edges: Edge[] = [];
  let pulses: Pulse[] = [];
  let colors = { glyph: [0, 0, 0] as RGB, accent: [0, 0, 0] as RGB, spark: [0, 0, 0] as RGB, glass: [0, 0, 0] as RGB };
  let frame = 0, last = 0, visible = true, running = false;
  let memoryLight = 1;
  let options = readOptions(canvas);
  let dpr = 1;
  let fluted = false;
  const scene = document.createElement("canvas");

  function readColors() {
    const probe = document.createElement("span");
    probe.hidden = true;
    canvas.after(probe);
    colors = {
      glyph: resolveColor(probe, "--mind-glyph"),
      accent: resolveColor(probe, "--accent"),
      spark: resolveColor(probe, "--spark"),
      glass: resolveColor(probe, "--ink"),
    };
    probe.remove();
  }

  function toPx(u: number, v: number): [number, number] {
    return [box.x + u * box.w, box.y + v * box.h];
  }

  function layout() {
    random = mulberry32(7);
    dpr = Math.min(devicePixelRatio || 1, 2);
    fluted = options.flutes > 0;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    scene.width = canvas.width;
    scene.height = canvas.height;

    cellH = width < 640 ? 11 : 14;
    cellW = cellH * 0.6;
    cols = Math.ceil(width / cellW);
    rows = Math.ceil(height / cellH);

    const base = options.base.endsWith("px") ? parseFloat(options.base) : height * parseFloat(options.base);
    const h = options.base.endsWith("px") ? base * options.height : height * options.height;
    const w = h * ASPECT;
    box = { x: width * options.anchor - w / 2, y: base - h * 0.97, w, h };

    // The silhouette, drawn soft at one pixel per cell, becomes the density field.
    const mask = document.createElement("canvas");
    mask.width = cols;
    mask.height = rows;
    const m = mask.getContext("2d", { willReadFrequently: true })!;
    const path = new Path2D();
    OUTLINE.forEach(([u, v], i) => {
      const [px, py] = toPx(u, v);
      const x = px / cellW, y = py / cellH;
      i ? path.lineTo(x, y) : path.moveTo(x, y);
    });
    path.closePath();
    m.filter = "blur(0.7px)";
    m.fillStyle = "#fff";
    m.fill(path);
    const soft = m.getImageData(0, 0, cols, rows).data;
    m.clearRect(0, 0, cols, rows);
    m.filter = "blur(4px)";
    m.fill(path);
    const wide = m.getImageData(0, 0, cols, rows).data;

    field = new Float32Array(cols * rows);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const a = soft[i * 4 + 3] / 255;
        if (a < 0.02) continue;
        const at = (dx: number, dy: number) => {
          const xx = Math.min(cols - 1, Math.max(0, x + dx)), yy = Math.min(rows - 1, Math.max(0, y + dy));
          return wide[(yy * cols + xx) * 4 + 3] / 255;
        };
        // Light from the upper left: surfaces facing it read denser.
        const nx = at(1, 0) - at(-1, 0), ny = (at(0, 1) - at(0, -1)) * (cellW / cellH);
        const facing = Math.max(0, nx * 0.6 + ny * 0.8) * 3;
        const rim = a > 0.15 && a < 0.85 ? 0.35 : 0;
        field[i] = a * Math.min(1, 0.34 + facing * 0.7 + rim);
      }
    }

    // The brain: nodes inside the skull, each wired to its nearest neighbours.
    nodes = [];
    while (nodes.length < 38) {
      const angle = random() * Math.PI * 2, r = Math.sqrt(random()) * 0.92;
      const [x, y] = toPx(BRAIN.x + Math.cos(angle) * BRAIN.rx * r, BRAIN.y + Math.sin(angle) * BRAIN.ry * r);
      nodes.push({ x, y, energy: random() * 0.4, memory: false });
    }
    const [mx, my] = toPx(BRAIN.x - BRAIN.rx * 0.1, BRAIN.y + BRAIN.ry * 0.05);
    nodes.push({ x: mx, y: my, energy: 1, memory: true });

    edges = [];
    const seen = new Set<string>();
    nodes.forEach((n, a) => {
      nodes
        .map((o, b) => ({ b, d: Math.hypot(o.x - n.x, o.y - n.y) }))
        .filter(({ b }) => b !== a)
        .sort((p, q) => p.d - q.d)
        .slice(0, n.memory ? 4 : 2 + Math.floor(random() * 2))
        .forEach(({ b }) => {
          const key = a < b ? `${a}-${b}` : `${b}-${a}`;
          if (seen.has(key)) return;
          seen.add(key);
          const o = nodes[b];
          const bend = (random() - 0.5) * 0.5;
          edges.push({ a, b, cx: (n.x + o.x) / 2 - (o.y - n.y) * bend, cy: (n.y + o.y) / 2 + (o.x - n.x) * bend });
        });
    });

    // Each brain cell remembers its nearest node, so glyphs glow with the network.
    brainCell = new Int16Array(cols * rows).fill(-1);
    brainFalloff = new Float32Array(cols * rows);
    const reach = Math.max(box.w * 0.08, cellW * 4);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (!field[i]) continue;
        const px = x * cellW + cellW / 2, py = y * cellH + cellH / 2;
        let best = -1, bestD = reach;
        nodes.forEach((n, k) => {
          const d = Math.hypot(n.x - px, n.y - py);
          if (d < bestD) { bestD = d; best = k; }
        });
        if (best >= 0) { brainCell[i] = best; brainFalloff[i] = 1 - bestD / reach; }
      }
    }
    pulses = [];
  }

  function step(dt: number) {
    const target = state === "recall" ? 1 : 0;
    memoryLight += (target - memoryLight) * Math.min(1, dt * 3);
    if (pulses.length < 9 && random() < dt * 6) {
      const edge = Math.floor(random() * edges.length);
      const { a, b } = edges[edge];
      const touchesMemory = nodes[a].memory || nodes[b].memory;
      if (!touchesMemory || memoryLight > 0.3) {
        pulses.push({ edge, forward: random() < 0.5, t: 0, speed: 0.6 + random() * 0.8 });
      }
    }
    pulses = pulses.filter((p) => {
      p.t += dt * p.speed;
      if (p.t < 1) return true;
      const e = edges[p.edge];
      nodes[p.forward ? e.b : e.a].energy = 1;
      return false;
    });
    for (const n of nodes) {
      n.energy = n.memory ? 0.55 + 0.45 * memoryLight * (0.6 + 0.4 * Math.sin(last / 400)) : n.energy * Math.exp(-dt * 1.4);
      if (n.memory && memoryLight < 0.5) n.energy *= memoryLight * 2;
    }
  }

  function draw(t: number) {
    const g = fluted ? scene.getContext("2d")! : ctx;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const k = options.intensity;
    g.clearRect(0, 0, width, height);
    g.font = `${cellH * 0.92}px ${FONT_FAMILY}`;
    g.textBaseline = "top";

    // Glyphs, bucketed by colour so the fill style changes only a few times a frame.
    const buckets: string[][] = Array.from({ length: 6 }, () => []);
    const places: number[][] = Array.from({ length: 6 }, () => []);
    const sway = t / 1000;
    for (let y = 0; y < rows; y++) {
      const shift = Math.sin(sway * 0.8 + y * 0.21) * 0.7;
      for (let x = 0; x < cols; x++) {
        const sx = Math.round(x + shift);
        if (sx < 0 || sx >= cols) continue;
        const i = y * cols + sx;
        const base = field[i];
        if (!base) continue;
        const n = brainCell[i];
        const glow = n >= 0 ? nodes[n].energy * brainFalloff[i] : 0;
        const d = Math.min(1, Math.max(0, base + rustle(x, y, sway) * 0.14 + glow * 0.5));
        const glyph = RAMP[Math.min(RAMP.length - 1, Math.floor(d * RAMP.length))];
        if (glyph === " ") continue;
        const level = Math.min(5, Math.floor(glow * 6));
        buckets[level].push(glyph);
        places[level].push(x, y);
      }
    }
    buckets.forEach((glyphs, level) => {
      g.fillStyle = css(mix(colors.glyph, colors.spark, level / 5), (0.7 + level * 0.06) * k);
      const at = places[level];
      for (let j = 0; j < glyphs.length; j++) g.fillText(glyphs[j], at[j * 2] * cellW, at[j * 2 + 1] * cellH);
    });

    g.save();
    g.lineJoin = "round";
    g.beginPath();
    FACE.forEach(([u, v], i) => {
      const [x, y] = toPx(u, v);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    });
    g.strokeStyle = css(colors.glyph, 0.12 * k);
    g.lineWidth = 6;
    g.stroke();
    g.strokeStyle = css(mix(colors.glyph, colors.spark, 0.4), 0.55 * k);
    g.lineWidth = 1.2;
    g.stroke();
    g.restore();

    // Pathways and the pulses running along them, over a low glow where the brain is.
    g.save();
    const [gx, gy] = toPx(BRAIN.x, BRAIN.y);
    const halo = g.createRadialGradient(gx, gy, 0, gx, gy, BRAIN.rx * box.w * 1.5);
    halo.addColorStop(0, css(colors.accent, 0.2 * k));
    halo.addColorStop(1, css(colors.accent, 0));
    g.fillStyle = halo;
    g.fillRect(gx - box.w, gy - box.w, box.w * 2, box.w * 2);
    g.globalCompositeOperation = "lighter";
    g.lineCap = "round";
    // Glow without shadowBlur, which is slow on software rasterisers: a wide faint
    // stroke under a thin bright one.
    for (const e of edges) {
      const a = nodes[e.a], b = nodes[e.b];
      const memory = a.memory || b.memory ? memoryLight : 1;
      const lit = Math.max(a.energy, b.energy) * memory;
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.quadraticCurveTo(e.cx, e.cy, b.x, b.y);
      g.strokeStyle = css(colors.accent, (0.06 + lit * 0.16) * k);
      g.lineWidth = 5 + lit * 4;
      g.stroke();
      g.strokeStyle = css(colors.accent, (0.24 + lit * 0.6) * k);
      g.lineWidth = 1 + lit * 1.1;
      g.stroke();
    }
    for (const p of pulses) {
      const e = edges[p.edge];
      const a = nodes[p.forward ? e.a : e.b], b = nodes[p.forward ? e.b : e.a];
      const u = p.t, v = 1 - u;
      const x = v * v * a.x + 2 * v * u * e.cx + u * u * b.x;
      const y = v * v * a.y + 2 * v * u * e.cy + u * u * b.y;
      g.fillStyle = css(colors.spark, 0.18 * k);
      g.beginPath();
      g.arc(x, y, 6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = css(colors.spark, 0.95 * k);
      g.beginPath();
      g.arc(x, y, 1.8, 0, Math.PI * 2);
      g.fill();
    }
    const memory = nodes[nodes.length - 1];
    g.lineWidth = 1.2;
    g.strokeStyle = css(colors.glyph, 0.8 * k * (1 - memoryLight));
    g.beginPath();
    g.arc(memory.x, memory.y, 7, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = css(colors.spark, 0.16 * k * memoryLight);
    g.beginPath();
    g.arc(memory.x, memory.y, 16, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = css(colors.spark, 0.7 * k * memoryLight);
    g.beginPath();
    g.arc(memory.x, memory.y, 9 + 3 * Math.sin(t / 300), 0, Math.PI * 2);
    g.stroke();
    for (const n of nodes) {
      const r = n.memory ? 4.5 : 1.4 + n.energy * 1.4;
      g.fillStyle = css(n.memory ? colors.spark : colors.accent, (n.memory ? 0.25 + 0.75 * n.energy : 0.3 + n.energy * 0.6) * k);
      g.beginPath();
      g.arc(n.x, n.y, r, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    if (fluted) compose(t);
  }


  // Fluted glass over the figure: the panel is cut into vertical reeds, and each
  // reed squeezes a wider slice of the figure behind it, like a ribbed pane.
  function compose(t: number) {
    const W = canvas.width, H = canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const left = Math.max(0, Math.round((box.x + box.w * 0.1) * dpr));
    const right = Math.min(W, Math.round((box.x + box.w * 1.12) * dpr));
    const bottom = Math.min(H, Math.round((box.y + box.h) * dpr));
    if (left > 0) ctx.drawImage(scene, 0, 0, left, H, 0, 0, left, H);
    if (right < W) ctx.drawImage(scene, right, 0, W - right, H, right, 0, W - right, H);
    if (bottom < H) ctx.drawImage(scene, left, bottom, right - left, H - bottom, left, bottom, right - left, H - bottom);
    const reed = Math.max(8, Math.round(options.flutes * dpr));
    for (let x = left; x < right; x += reed) {
      const w = Math.min(reed, right - x);
      const span = w * 1.22;
      ctx.drawImage(scene, x - (span - w) / 2, 0, span, bottom, x, 0, w, bottom);
    }
    // Light on the reeds: a bright edge, a shaded edge, and one slow reflection
    // sweeping across the pane.
    const k = options.intensity;
    const sheen = ctx.createLinearGradient(0, 0, reed, 0);
    sheen.addColorStop(0, css(colors.glass, 0.16 * k));
    sheen.addColorStop(0.18, css(colors.glass, 0.03 * k));
    sheen.addColorStop(0.75, css([0, 0, 0], 0));
    sheen.addColorStop(1, css([0, 0, 0], 0.16 * k));
    for (let x = left; x < right; x += reed) {
      ctx.setTransform(1, 0, 0, 1, x, 0);
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, Math.min(reed, right - x), bottom);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const sweep = ((t / 9000) % 1) * 1.6 - 0.3;
    const sx = left + (right - left) * sweep;
    const band = ctx.createLinearGradient(sx - 160 * dpr, 0, sx + 160 * dpr, bottom);
    band.addColorStop(0, css(colors.glass, 0));
    band.addColorStop(0.5, css(colors.glass, 0.07 * k));
    band.addColorStop(1, css(colors.glass, 0));
    ctx.fillStyle = band;
    ctx.fillRect(left, 0, right - left, bottom);
    ctx.fillStyle = css(colors.glass, 0.18 * k);
    ctx.fillRect(left, 0, Math.max(1, dpr), bottom);
    ctx.fillRect(right - Math.max(1, dpr), 0, Math.max(1, dpr), bottom);
  }

  function tick(now: number) {
    running = false;
    if (!visible || document.hidden) return;
    const dt = Math.min(0.1, (now - last) / 1000 || 0);
    // About 30 frames a second: the rustle is slow, and this halves the work.
    if (now - last >= 32) {
      last = now;
      step(dt);
      draw(now);
    }
    schedule();
  }

  function schedule() {
    if (running || reduced.matches) return;
    running = true;
    frame = requestAnimationFrame(tick);
  }

  function still() {
    nodes.forEach((n, i) => (n.energy = n.memory ? (state === "recall" ? 1 : 0) : (i % 3) / 3));
    memoryLight = state === "recall" ? 1 : 0;
    draw(4000);
  }

  function refresh() {
    options = readOptions(canvas);
    readColors();
    layout();
    if (reduced.matches) still();
    else schedule();
  }

  new ResizeObserver(() => refresh()).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) schedule();
  }).observe(canvas);
  document.addEventListener("visibilitychange", () => schedule());
  reduced.addEventListener("change", refresh);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", refresh);
  new MutationObserver(refresh).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  return {
    setState(next: State) {
      state = next;
      if (reduced.matches) still();
    },
    stop() {
      cancelAnimationFrame(frame);
    },
  };
}

export async function whenFontReady() {
  try {
    await document.fonts.load(`14px ${FONT_FAMILY}`);
  } catch {
    // The system mono is a fine fallback for the figure.
  }
}
