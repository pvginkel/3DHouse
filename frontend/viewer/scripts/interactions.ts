/**
 * Drives the viewer with real input — mouse, keyboard and touch (CDP) — and checks
 * what happened through `window.__viewer` and `viewer.__internals()`. Headless
 * Chromium on SwiftShader, like the screenshots.
 *
 *   pnpm viewer:interactions                    every test, against model/house.yaml
 *   pnpm viewer:interactions --only keys,ruler  some of them
 *
 * The API is only used to set a scene up (a pose, a framed element, the page's notes)
 * and to find where on screen to point; every action under test is an input event,
 * but what a page asks of the viewer's API that no input drives: a note's anchor
 * resolved or lost on an edited house, a flight to a saved view, a spot or a saved
 * measurement. Values shown by the dimensions and the ruler, and the anchors notes
 * are pinned to, are checked against model/house.yaml as written.
 * It starts its own Vite server, so it runs whether or not the dev server is up.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { createServer } from 'vite';
import YAML from 'yaml';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const here = path.dirname(fileURLToPath(import.meta.url));
const frontend = path.resolve(here, '../..');
const argv = process.argv.slice(2);
const onlyIdx = argv.indexOf('--only');
const only = onlyIdx >= 0 ? argv[onlyIdx + 1].split(',') : null;

const house: Any = YAML.parse(readFileSync(path.resolve(frontend, '../model/house.yaml'), 'utf8'));
const levels: Any[] = house.levels;
const L0 = levels[0].id as string;
const L1 = levels[1]?.id as string | undefined;
const yRoom = (id: string): Any => house.rooms.find((r: Any) => r.id === id);
const yWall = (id: string): Any => house.walls.find((w: Any) => w.id === id);
const yOpening = (id: string): Any => house.openings.find((o: Any) => o.id === id);
const indoor0: Any[] = house.rooms.filter((r: Any) => r.level === L0 && !r.outdoor);
/** The room to stand in: the living room, else the largest indoor room of the ground floor. */
const ROOM: string =
  indoor0.find((r) => /woon|wonen|living/i.test(r.id))?.id ??
  [...indoor0].sort((a, b) => bboxArea(b.outline) - bboxArea(a.outline))[0].id;
/** The window to hover: the one with the most panels in a wall. */
const WINDOW: string = [...house.openings]
  .filter((o: Any) => o.type === 'window' && o.wall)
  .sort((a: Any, b: Any) => (b.panels ?? 1) - (a.panels ?? 1))[0].id;

// --- note anchors, from house.yaml as written (docs/plan.md, Phase 2) ----------------------

type V3 = [number, number, number];
interface Spot {
  anchor: { element: string; side: string; x: number; y: number };
  /** The spot on the face, and the face's outward normal. */
  point: V3;
  normal: V3;
}

function inRing(p: number[], ring: number[][]): boolean {
  let r = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
}
const levelZ = (id: string): number => levels.find((l) => l.id === id).elevation;

/** A wall in its own frame, as house-format.md has it: s along from→to, t to the left. */
function wallOf(w: Any) {
  const len = Math.hypot(w.to[0] - w.from[0], w.to[1] - w.from[1]);
  const dir = [(w.to[0] - w.from[0]) / len, (w.to[1] - w.from[1]) / len];
  const nrm = [-dir[1], dir[0]];
  const th = w.thickness;
  const [tMin, tMax] = w.side === 'left' ? [-th, 0] : w.side === 'right' ? [0, th] : [-th / 2, th / 2];
  return { len, dir, nrm, tMin, tMax, baseZ: levelZ(w.level) + (w.base ?? 0) };
}

/** The spot x along a wall and y up from its foot, on one of its faces. */
function wallSpot(w: Any, side: 'left' | 'right', x: number, y: number): Spot {
  const f = wallOf(w);
  const [t, k] = side === 'left' ? [f.tMax, 1] : [f.tMin, -1];
  return {
    anchor: { element: w.id, side, x, y },
    point: [w.from[0] + f.dir[0] * x + f.nrm[0] * t, w.from[1] + f.dir[1] * x + f.nrm[1] * t, f.baseZ + y],
    normal: [f.nrm[0] * k, f.nrm[1] * k, 0],
  };
}

/** The face of a wall away from every indoor room of its level. */
function outside(w: Any): 'left' | 'right' {
  const f = wallOf(w);
  const m = [w.from[0] + f.dir[0] * (f.len / 2), w.from[1] + f.dir[1] * (f.len / 2)];
  const off = (t: number) => [m[0] + f.nrm[0] * t, m[1] + f.nrm[1] * t];
  const rooms = house.rooms.filter((r: Any) => r.level === w.level && !r.outdoor);
  return rooms.some((r: Any) => inRing(off(f.tMax + 60), r.outline)) ? 'right' : 'left';
}

/** The middle of the longest stretch of a wall that no opening of it reaches. */
function freeStretch(w: Any): number {
  const f = wallOf(w);
  const cuts = house.openings.filter((o: Any) => o.wall === w.id).map((o: Any) => [o.offset, o.offset + o.width]).sort((a: number[], b: number[]) => a[0] - b[0]);
  let best = [0, 0];
  let at = 0;
  for (const [a, b] of [...cuts, [f.len, f.len]]) {
    if (a - at > best[1] - best[0]) best = [at, a];
    at = Math.max(at, b);
  }
  return (best[0] + best[1]) / 2;
}

/** A roof's frame, as anchors have it: x along the eave and y up the slope from its first point. */
function roofOf(r: Any) {
  const o = r.outline;
  let n = [0, 0, 0];
  for (let i = 0; i < o.length; i++) {
    const [a, b] = [o[i], o[(i + 1) % o.length]];
    n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])];
  }
  const l = Math.hypot(n[0], n[1], n[2]) * Math.sign(n[2]);
  n = n.map((v) => v / l);
  const hl = Math.hypot(n[0], n[1]);
  let h = [-n[1] / hl, n[0] / hl, 0];
  let sv = [n[1] * h[2] - n[2] * h[1], n[2] * h[0] - n[0] * h[2], n[0] * h[1] - n[1] * h[0]];
  if (sv[2] < 0) {
    sv = sv.map((v) => -v);
    h = h.map((v) => -v);
  }
  const at = (x: number, y: number): V3 => [0, 1, 2].map((k) => o[0][k] + h[k] * x + sv[k] * y) as V3;
  const local = (p: number[]) => [0, 1].map((j) => [0, 1, 2].reduce((acc, k) => acc + (p[k] - o[0][k]) * (j ? sv[k] : h[k]), 0));
  /** z of the top face above a plan point. */
  const zAt = (x: number, y: number) => o[0][2] + (n[0] * (o[0][0] - x) + n[1] * (o[0][1] - y)) / n[2];
  return { n: n as V3, h, s: sv, at, local, zAt };
}

/** On the roof with the largest outline, the spot of its top face farthest from its windows and edges. */
function roofSpot(): Spot & { roof: Any } {
  const area = (r: Any) => bboxArea(r.outline);
  const roof = [...house.roofs].sort((a: Any, b: Any) => area(b) - area(a))[0];
  const f = roofOf(roof);
  const ring = roof.outline.map((p: number[]) => f.local(p));
  const wins = house.openings.filter((o: Any) => o.roof === roof.id).map((o: Any) => {
    const c = f.local([o.at[0], o.at[1], f.zAt(o.at[0], o.at[1])]);
    return { c, hw: o.width / 2, hl: o.length / 2 };
  });
  const xs = ring.map((p: number[]) => p[0]);
  const ys = ring.map((p: number[]) => p[1]);
  let best: number[] = [];
  let clear = -1;
  for (let x = Math.min(...xs); x <= Math.max(...xs); x += 10) {
    for (let y = Math.min(...ys); y <= Math.max(...ys); y += 10) {
      if (!inRing([x, y], ring)) continue;
      let d = Infinity;
      for (let i = 0; i < ring.length; i++) {
        const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
        const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / l2));
        d = Math.min(d, Math.hypot(x - a[0] - t * (b[0] - a[0]), y - a[1] - t * (b[1] - a[1])));
      }
      for (const w of wins) d = Math.min(d, Math.max(Math.abs(x - w.c[0]) - w.hw, Math.abs(y - w.c[1]) - w.hl));
      if (d > clear) {
        clear = d;
        best = [x, y];
      }
    }
  }
  return { roof, anchor: { element: roof.id, side: 'top', x: best[0], y: best[1] }, point: f.at(best[0], best[1]), normal: f.n };
}

function bboxArea(ring: number[][]): number {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
}

// The dev page needs no backend: the config leaves out its check for one.
process.env.SKIP_BACKEND_PROBE = 'true';
const server = await createServer({
  root: frontend,
  configFile: path.join(frontend, 'vite.config.ts'),
  logLevel: 'warn',
  clearScreen: false,
  server: { host: '127.0.0.1', port: 5198, strictPort: false, hmr: false },
});
await server.listen();
const base = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5198/';
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

const DESKTOP = { width: 1400, height: 900 };
const PHONE = { width: 390, height: 844 };

interface Ctx {
  page: Page;
  /** A tap at page coordinates, as touch events through CDP. */
  tap(x: number, y: number): Promise<void>;
}

async function open(opts: { phone?: boolean; ui?: boolean; view?: string }): Promise<Ctx & { close(): Promise<void>; errors: string[] }> {
  const phone = !!opts.phone;
  const context = await browser.newContext({
    viewport: phone ? PHONE : DESKTOP,
    deviceScaleFactor: 1,
    isMobile: phone,
    hasTouch: phone,
  });
  const page = await context.newPage();
  // tsx (esbuild keepNames) wraps named functions in __name(); the page has none.
  await page.addInitScript({ content: 'window.__name = (f) => f;' });
  const errors: string[] = [];
  (page as Any).__errors = errors;
  page.on('pageerror', (e) => errors.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  const q = new URLSearchParams();
  if (!opts.ui) q.set('ui', '0');
  if (opts.view) q.set('view', opts.view);
  await page.goto(`${base}viewer/?${q}`);
  await page.waitForFunction(() => window.__viewer?.ready === true, null, { timeout: 60_000 });
  await idle(page);
  const cdp = await context.newCDPSession(page);
  return {
    page,
    errors,
    async tap(x, y) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
    close: () => context.close(),
  };
}

/** Waits until the viewer has stopped drawing; a viewer that never settles fails the test. */
async function idle(page: Page, timeout = 20_000): Promise<void> {
  const settled = await page.evaluate(
    (ms) => Promise.race([window.__viewer!.idle().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]),
    timeout,
  );
  if (!settled) {
    const why = await page.evaluate(async () => {
      const i = (window.__viewer!.viewer as Any).__internals();
      const f0 = i.renderer.info.render.frame;
      let ticks = 0;
      const t0 = performance.now();
      while (performance.now() - t0 < 500) {
        await new Promise((r) => requestAnimationFrame(r));
        ticks++;
      }
      const ul = await Promise.race([i.underlays.ready(i.house).then(() => 'ready', () => 'rejected'), new Promise((r) => setTimeout(() => r('pending'), 2000))]);
      const f1 = i.renderer.info.render.frame;
      const again = await Promise.race([window.__viewer!.viewer.idle().then(() => 'resolved'), new Promise((r) => setTimeout(() => r('pending'), 3000))]);
      return `flying ${i.nav.flying}, fading ${i.model.fading.size}, ${ticks} rAF ticks drew ${f1 - f0} frames in 0.5 s, underlays ${ul}; idle again ${again} after ${i.renderer.info.render.frame - f1} frames`;
    });
    throw new Error(`viewer never settled (${why})${((page as Any).__errors as string[]).map((e) => `\n        ${e}`).join('')}`);
  }
}

/** Waits for a page condition; fails with `what` instead of a bare timeout. */
async function until<A>(page: Page, what: string, fn: (arg: A) => unknown, arg: A, timeout = 15_000): Promise<void> {
  try {
    await page.waitForFunction(fn as Any, arg, { timeout, polling: 'raf' });
  } catch {
    throw new Error(`timed out waiting for: ${what}`);
  }
}

/** Page coordinates of the canvas point (x, y). */
async function toPage(page: Page, p: [number, number]): Promise<[number, number]> {
  const r = await page.locator('#viewer canvas').boundingBox();
  return [r!.x + p[0], r!.y + p[1]];
}

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

/** Numbers shown in the dimension labels (`≈ 297 cm`, `sill ≈ 112 cm`). */
async function dimTexts(page: Page): Promise<string[]> {
  return page.$$eval('.hv-dim', (els) => els.map((e) => e.textContent ?? ''));
}
const num = (s: string) => Number(/(-?\d+(?:\.\d+)?)\s*cm/.exec(s)?.[1]);
function shows(texts: string[], value: number, prefix = ''): boolean {
  return texts.some((t) => t.startsWith(prefix) && Math.abs(num(t) - value) <= 0.5 + 1e-9);
}

// --- scene set-up in the page --------------------------------------------------------------

/** A floor point 1.2–3 m ahead of the camera that a click would walk to, and its screen spot. */
async function floorAhead(page: Page): Promise<{ screen: [number, number]; point: number[] } | null> {
  return page.evaluate(() => {
    const v = window.__viewer!.viewer as Any;
    const { nav, walker } = v.__internals();
    const f = nav.forward();
    const h = Math.hypot(f.x, f.y) || 1;
    const feet = nav.position.z - 160;
    for (const d of [300, 250, 200, 150, 120]) {
      const p: [number, number, number] = [nav.position.x + (f.x / h) * d, nav.position.y + (f.y / h) * d, feet];
      const s = v.toScreen(p);
      if (!s || s[0] < 10 || s[1] < 10 || s[0] > innerWidth - 10 || s[1] > innerHeight - 10) continue;
      const t = walker.pick(s[0], s[1]);
      if (t && !t.stair && Math.hypot(t.point.x - p[0], t.point.y - p[1]) < 40) return { screen: s, point: [t.point.x, t.point.y, t.point.z] };
    }
    return null;
  });
}

async function cameraAt(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const p = (window.__viewer!.viewer as Any).__internals().nav.position;
    return [p.x, p.y, p.z];
  });
}

async function walkByClick(c: Ctx, touch: boolean): Promise<void> {
  const { page } = c;
  const t = await floorAhead(page);
  check(t, 'no walkable floor ahead of the camera');
  const [x, y] = await toPage(page, t.screen);
  if (touch) await c.tap(x, y);
  else await page.mouse.click(x, y);
  await until(
    page,
    'the camera to arrive at the clicked floor point',
    (p) => {
      const n = (window.__viewer!.viewer as Any).__internals().nav;
      return !n.flying && Math.hypot(n.position.x - p[0], n.position.y - p[1]) < 5 && Math.abs(n.position.z - p[2] - 160) < 2;
    },
    t.point,
  );
}

/** Records the viewer's note events in the page, in `window.__events`. */
async function listen(page: Page): Promise<void> {
  await page.evaluate(() => {
    const v = window.__viewer!.viewer;
    const w = window as Any;
    w.__events = { place: [], noteclick: [], noteslost: [] };
    for (const k of ['place', 'noteclick', 'noteslost'] as const) v.on(k, (x: Any) => w.__events[k].push(x));
  });
}

/**
 * An overview camera on a spot from in front of its face, `dist` away, raised by `lift`
 * if upright; the spot's page position.
 */
async function lookAt(page: Page, spot: Spot, lift = 0.25, dist = 500): Promise<[number, number]> {
  await page.evaluate(
    ([p, n, d, up]) => {
      const v = window.__viewer!.viewer as Any;
      v.goHome({ animate: false });
      const { nav } = v.__internals();
      // Upright faces from a little above; level ones at a slant, so the camera's up is not its view.
      const w = Math.abs(n[2]) < 0.9 ? [n[0], n[1], n[2] + up] : [0.4, -0.4, n[2]];
      const l = Math.hypot(w[0], w[1], w[2]);
      nav.setPose({ position: nav.position.clone().set(p[0] + (w[0] / l) * d, p[1] + (w[1] / l) * d, p[2] + (w[2] / l) * d), target: nav.position.clone().set(p[0], p[1], p[2]), fov: 40 }, 'orbit');
    },
    [spot.point, spot.normal, dist, lift] as [V3, V3, number, number],
  );
  await idle(page);
  const s = await page.evaluate((p) => window.__viewer!.viewer.toScreen(p), spot.point);
  check(s, `spot ${JSON.stringify(spot.anchor)} behind the camera`);
  return toPage(page, s);
}

/** A click or a tap in placing mode, and what the viewer placed. */
async function place(c: Ctx, at: [number, number], touch: boolean): Promise<Any> {
  const { page } = c;
  await page.evaluate(() => window.__viewer!.viewer.setPlacing(true));
  const n = await page.evaluate(() => (window as Any).__events.place.length);
  if (touch) await c.tap(at[0], at[1]);
  else await page.mouse.click(at[0], at[1]);
  await until(page, 'a place event', (k) => (window as Any).__events.place.length > k, n);
  await page.evaluate(() => window.__viewer!.viewer.setPlacing(false));
  return page.evaluate(() => (window as Any).__events.place.at(-1));
}

function checkAnchor(what: string, got: Any, want: Spot['anchor']): void {
  const a = got?.anchor;
  check(a, `${what}: placed nothing (${got?.reason}: ${got?.message})`);
  check(a.element === want.element && a.side === want.side, `${what}: placed on ${a.element} ${a.side}, not ${want.element} ${want.side}`);
  check(Math.hypot(a.x - want.x, a.y - want.y) <= 3, `${what}: placed at ${a.x.toFixed(1)}, ${a.y.toFixed(1)}, not ${want.x.toFixed(1)}, ${want.y.toFixed(1)}`);
}

/** The anchor's point in the viewer lies where house.yaml puts the spot: on its face, or behind it for an opening. */
async function checkPoint(page: Page, what: string, a: Any, spot: Spot, depth: number): Promise<void> {
  const p = await page.evaluate((x) => window.__viewer!.viewer.anchorPoint(x), a);
  check(p, `${what}: its anchor is lost`);
  const d = [0, 1, 2].map((k) => p[k] - spot.point[k]);
  const along = d[0] * spot.normal[0] + d[1] * spot.normal[1] + d[2] * spot.normal[2];
  const across = Math.hypot(...d.map((v, k) => v - along * spot.normal[k]));
  check(across <= 3 && along <= 0.5 && along >= -depth - 0.5, `${what}: anchored at ${p.map((v: number) => v.toFixed(1))}, not at ${spot.point.map((v) => v.toFixed(1))}`);
}

/** Shows one note on an anchor, clicks or taps its tag, and checks the viewer says which note it was. */
async function clickTag(c: Ctx, anchor: Any, touch: boolean): Promise<void> {
  const { page } = c;
  await page.evaluate((a) => window.__viewer!.viewer.setNotes([{ id: 'tagged', anchor: a, colour: '#d9480f' }]), anchor);
  await idle(page);
  const s = await page.evaluate(() => {
    const v = window.__viewer!.viewer as Any;
    const t = v.__internals().notes.tags[0];
    return t.sprite.visible ? v.toScreen([t.sprite.position.x, t.sprite.position.y, t.sprite.position.z]) : null;
  });
  check(s, 'no tag drawn');
  const [x, y] = await toPage(page, s);
  // Not so soon after the placing click that the two make a double click.
  await page.waitForTimeout(500);
  if (touch) await c.tap(x, y);
  else await page.mouse.click(x, y);
  await until(page, 'the tag click', () => (window as Any).__events.noteclick.at(-1) === 'tagged', null);
  await page.evaluate(() => {
    (window as Any).__events.noteclick.length = 0;
    window.__viewer!.viewer.setNotes([]);
  });
  await page.waitForTimeout(500);
}

/** By rule: the longest outside wall of the ground floor, at the middle of its longest stretch without openings. */
function outsideWallSpot(): Spot {
  const walls = house.walls.filter((w: Any) => w.level === L0 && w.kind === 'exterior');
  const wall = [...walls].sort((a: Any, b: Any) => wallOf(b).len - wallOf(a).len)[0];
  return wallSpot(wall, outside(wall), freeStretch(wall), 100);
}

/** The middle of the window with the most panels, seen from outside. */
function windowSpot(): Spot {
  const o = yOpening(WINDOW);
  const host = yWall(o.wall);
  const s = wallSpot(host, outside(host), o.offset + o.width / 2, (o.sill ?? 0) - (host.base ?? 0) + o.height / 2);
  return { ...s, anchor: { element: WINDOW, side: s.anchor.side, x: o.width / 2, y: o.height / 2 } };
}

// --- the tests -----------------------------------------------------------------------------

const tests: Record<string, () => Promise<void>> = {
  async 'walk-click-desktop'() {
    const c = await open({ view: `room-${ROOM}` });
    try {
      await walkByClick(c, false);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'walk-tap-phone'() {
    const c = await open({ view: `room-${ROOM}`, phone: true });
    try {
      await walkByClick(c, true);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async keys() {
    const c = await open({ view: `room-${ROOM}` });
    const { page } = c;
    try {
      const fwd = await page.evaluate(() => {
        const f = (window.__viewer!.viewer as Any).__internals().nav.forward();
        const h = Math.hypot(f.x, f.y);
        return [f.x / h, f.y / h];
      });
      const right = [fwd[1], -fwd[0]];
      // Each key walks the camera at least 30 cm the right way.
      for (const [key, dir] of [
        ['w', fwd],
        ['s', [-fwd[0], -fwd[1]]],
        ['d', right],
        ['a', [-right[0], -right[1]]],
        ['ArrowUp', fwd],
        ['ArrowDown', [-fwd[0], -fwd[1]]],
      ] as [string, number[]][]) {
        const start = await cameraAt(page);
        await page.keyboard.down(key);
        try {
          await until(
            page,
            `'${key}' to walk 30 cm`,
            ([s, d]) => {
              const p = (window.__viewer!.viewer as Any).__internals().nav.position;
              return (p.x - s[0]) * d[0] + (p.y - s[1]) * d[1] > 30;
            },
            [start, dir],
            8000,
          );
        } finally {
          await page.keyboard.up(key);
        }
      }
      // ←/→ turn without moving.
      for (const [key, sign] of [
        ['ArrowLeft', 1],
        ['ArrowRight', -1],
      ] as [string, number][]) {
        const [start, f0] = await page.evaluate(() => {
          const n = (window.__viewer!.viewer as Any).__internals().nav;
          const f = n.forward();
          return [[n.position.x, n.position.y], Math.atan2(f.y, f.x)];
        });
        await page.keyboard.down(key);
        try {
          await until(
            page,
            `'${key}' to turn 20°`,
            ([a0, s]) => {
              const f = (window.__viewer!.viewer as Any).__internals().nav.forward();
              let d = Math.atan2(f.y, f.x) - a0;
              d = Math.atan2(Math.sin(d), Math.cos(d));
              return d * s > (20 * Math.PI) / 180;
            },
            [f0 as number, sign],
            8000,
          );
        } finally {
          await page.keyboard.up(key);
        }
        const end = await cameraAt(page);
        check(Math.hypot(end[0] - (start as number[])[0], end[1] - (start as number[])[1]) < 1, `'${key}' moved the camera`);
      }
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async doorway() {
    const c = await open({});
    const { page } = c;
    try {
      // The widest door between two indoor rooms of the ground floor; stand 1 m before it, facing it.
      const door = await page.evaluate((level) => {
        const v = window.__viewer!.viewer as Any;
        const { built } = v.__internals();
        const plan = v.planData(level);
        const inside = (p: number[], ring: number[][]) => {
          let r = false;
          for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i];
            const [xj, yj] = ring[j];
            if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) r = !r;
          }
          return r;
        };
        const roomOf = (p: number[]) => plan.rooms.find((r: Any) => !r.outdoor && r.rings.length && inside(p, r.rings[0]))?.id;
        let best: Any = null;
        for (const e of built.elements) {
          const o = e.opening;
          if (e.kind !== 'opening' || o?.type !== 'door' || !o.wall || built.levels[e.levelIndex].id !== level) continue;
          const w = built.elements.find((x: Any) => x.id === e.host)?.wall;
          if (!w) continue;
          const s = (o.wall.s0 + o.wall.s1) / 2;
          const c = [w.from[0] + w.dir[0] * s, w.from[1] + w.dir[1] * s];
          const a = roomOf([c[0] - w.nrm[0] * 60, c[1] - w.nrm[1] * 60]);
          const b = roomOf([c[0] + w.nrm[0] * 60, c[1] + w.nrm[1] * 60]);
          const width = o.wall.s1 - o.wall.s0;
          if (a && b && a !== b && (!best || width > best.width)) best = { id: e.id, a, b, c, n: w.nrm, z: o.wall.floorZ, width };
        }
        if (!best) return null;
        v.enterRoom(best.a, { animate: false });
        const n = best.n;
        const pos = { x: best.c[0] - n[0] * 100, y: best.c[1] - n[1] * 100, z: best.z + 160 };
        const { nav } = v.__internals();
        nav.setPose(
          { position: nav.position.clone().set(pos.x, pos.y, pos.z), target: nav.position.clone().set(pos.x + n[0] * 300, pos.y + n[1] * 300, pos.z), fov: nav.perspective.fov },
          'look',
        );
        return best;
      }, L0);
      check(door, 'no door between two indoor rooms on the ground floor');
      check((await page.evaluate(() => window.__viewer!.viewer.currentRoom())) === door.a, `not standing in ${door.a}`);
      await page.keyboard.down('w');
      try {
        await until(page, `walking through door ${door.id} into ${door.b}`, (b) => window.__viewer!.viewer.currentRoom() === b, door.b, 10_000);
      } finally {
        await page.keyboard.up('w');
      }
      const level = await page.evaluate(() => window.__viewer!.viewer.currentLevel());
      check(level === L0, `level changed to ${level}`);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async stair() {
    check(L1, 'only one level');
    const c = await open({});
    const { page } = c;
    try {
      // Stand at the foot of a ground-floor stair, looking up it.
      const target = await page.evaluate((level) => {
        const v = window.__viewer!.viewer as Any;
        const { built, nav } = v.__internals();
        const e = built.elements.find((x: Any) => x.stair && built.levels[x.levelIndex].id === level);
        if (!e) return null;
        const st = e.stair;
        const [p0, p1] = st.path;
        const l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const d = [(p1[0] - p0[0]) / l, (p1[1] - p0[1]) / l];
        const room = v.rooms().find((r: Any) => r.levelId === level && !r.outdoor && v.planData(level).rooms.some((pr: Any) => pr.id === r.id));
        v.enterRoom(room.id, { animate: false });
        const eye = [p0[0] - d[0] * 150, p0[1] - d[1] * 150, st.bottom + 160];
        nav.setPose(
          { position: nav.position.clone().set(eye[0], eye[1], eye[2]), target: nav.position.clone().set(p0[0] + d[0] * 100, p0[1] + d[1] * 100, st.bottom + 60), fov: nav.perspective.fov },
          'look',
        );
        return { top: st.top, id: e.id };
      }, L0);
      check(target, 'no stair on the ground floor');
      // The room's solids and ghosts are set by the next frame: pick against what the click meets.
      await idle(page);
      // Find a tread on screen.
      const screen = await page.evaluate((id) => {
        const v = window.__viewer!.viewer as Any;
        const { built, walker } = v.__internals();
        const st = built.elements.find((x: Any) => x.id === id).stair;
        const [p0, p1] = st.path;
        const l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const d = [(p1[0] - p0[0]) / l, (p1[1] - p0[1]) / l];
        for (let t = 20; t < l; t += 10) {
          const s = v.toScreen([p0[0] + d[0] * t, p0[1] + d[1] * t, st.bottom + ((st.top - st.bottom) * t) / (l * 2)]);
          if (!s) continue;
          for (const dy of [0, 4, -4, 8, -8]) {
            const hit = walker.pick(s[0], s[1] + dy);
            if (hit?.stair?.built.id === id) return [s[0], s[1] + dy] as [number, number];
          }
        }
        return null;
      }, target.id);
      check(screen, `stair ${target.id} not clickable from its foot`);
      const [x, y] = await toPage(page, screen);
      await page.mouse.click(x, y);
      await until(
        page,
        `arriving on ${L1} after clicking stair ${target.id}`,
        ([l1, top]) => {
          const v = window.__viewer!.viewer as Any;
          const n = v.__internals().nav;
          return !n.flying && v.currentLevel() === l1 && Math.abs(n.position.z - top - 160) < 2;
        },
        [L1, target.top] as [string, number],
      );
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async hover() {
    const c = await open({});
    const { page } = c;
    try {
      const yo = yOpening(WINDOW);
      const yw = yWall(yo.wall);
      const spots = await page.evaluate(
        ([id, host]) => {
          const v = window.__viewer!.viewer as Any;
          const { built } = v.__internals();
          v.frame(id, { animate: false });
          v.showDimensions(null);
          const o = built.elements.find((x: Any) => x.id === id).opening.wall;
          const w = built.elements.find((x: Any) => x.id === host).wall;
          const at = (s: number, z: number) => v.toScreen([w.from[0] + w.dir[0] * s, w.from[1] + w.dir[1] * s, z]);
          const below = o.z0 - o.floorZ > 40 ? at((o.s0 + o.s1) / 2, (o.z0 + o.floorZ) / 2) : at(o.s0 - 30, o.floorZ + 100);
          return { window: at((o.s0 + o.s1) / 2, (o.z0 + o.z1) / 2), wall: below };
        },
        [WINDOW, yo.wall],
      );
      await idle(page);

      // The window: width, height and sill as written.
      let [x, y] = await toPage(page, spots.window);
      await page.mouse.move(x, y);
      await until(page, `hovering ${WINDOW}`, (k) => (window.__viewer!.viewer as Any).__internals().dims.current() === k, `element:${WINDOW}`);
      let t = await dimTexts(page);
      check(shows(t, yo.width), `window width ${yo.width} not in ${t}`);
      check(shows(t, yo.height), `window height ${yo.height} not in ${t}`);
      check(shows(t, yo.sill ?? 0, 'sill'), `window sill ${yo.sill} not in ${t}`);

      // Its wall: length and height.
      [x, y] = await toPage(page, spots.wall);
      await page.mouse.move(x, y);
      await until(page, `hovering wall ${yo.wall}`, (k) => (window.__viewer!.viewer as Any).__internals().dims.current() === k, `element:${yo.wall}`);
      t = await dimTexts(page);
      const len = Math.hypot(yw.to[0] - yw.from[0], yw.to[1] - yw.from[1]);
      const h = yw.height ?? levels.find((l) => l.id === yw.level)?.height;
      check(shows(t, len), `wall length ${len.toFixed(1)} not in ${t}`);
      if (!yw.top) check(shows(t, h), `wall height ${h} not in ${t}`);

      // A room's floor in the plan: width × depth and ceiling.
      const yr = yRoom(ROOM);
      const spot = await page.evaluate(
        ([room, level]) => {
          const v = window.__viewer!.viewer as Any;
          v.setView(`plan-${level}`);
          const r = v.rooms().find((x: Any) => x.id === room);
          return v.toScreen([r.anchor[0] + 40, r.anchor[1] + 40, r.anchor[2]]);
        },
        [ROOM, L0],
      );
      await idle(page);
      [x, y] = await toPage(page, spot);
      await page.mouse.move(x, y);
      await until(page, `hovering room ${ROOM}`, (k) => (window.__viewer!.viewer as Any).__internals().dims.current() === k, `room:${ROOM}`);
      t = await dimTexts(page);
      const xs = yr.outline.map((p: number[]) => p[0]);
      const ys = yr.outline.map((p: number[]) => p[1]);
      check(shows(t, Math.max(...xs) - Math.min(...xs)), `room width not in ${t}`);
      check(shows(t, Math.max(...ys) - Math.min(...ys)), `room depth not in ${t}`);
      check(shows(t, yr.ceiling, 'ceiling'), `room ceiling ${yr.ceiling} not in ${t}`);

      // Moving off the house clears them.
      await page.mouse.move(3, 3);
      await until(page, 'dimensions to clear', () => (window.__viewer!.viewer as Any).__internals().dims.current() === null, null);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async ruler() {
    const c = await open({ ui: true, view: `plan-${L0}` });
    const { page } = c;
    try {
      // Two corners of the stand-in room, a known distance apart in house.yaml.
      const ring: number[][] = yRoom(ROOM).outline;
      const [a, b] = [ring[0], ring[1]];
      const known = Math.hypot(b[0] - a[0], b[1] - a[1]);
      await page.click('.tb-btn.ruler');
      await until(page, 'ruler on', () => window.__viewer!.viewer.state().ruler, null);
      const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
      const cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
      const z = yRoom(ROOM).floor ?? 0;
      // Along the room's first side the ruler snaps to an edge, at most 9 px from the
      // pointer, and its marker is drawn there.
      const along = await page.evaluate(({ a, b, z }) => {
        const v = window.__viewer!.viewer as Any;
        for (const t of [0.5, 0.4, 0.6, 0.3, 0.7]) {
          const s = v.toScreen([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z]);
          if (s && v.__internals().ruler.snap(s[0], s[1])?.kind === 'edge') return s as [number, number];
        }
        return null;
      }, { a, b, z });
      check(along, `no point along ${ROOM}'s first side snaps to an edge`);
      const [ex, ey] = await toPage(page, along);
      await page.mouse.move(ex, ey);
      await until(page, 'the edge marker at the pointer', ([x, y]) => {
        const r = document.querySelector('.hv-snap.edge')?.getBoundingClientRect();
        return r && Math.hypot(r.x + r.width / 2 - x, r.y + r.height / 2 - y) <= 10;
      }, [ex, ey]);
      for (const [i, p] of [a, b].entries()) {
        // Click a little inside the room, off the corner: the snap has to find it.
        const l = Math.hypot(cx - p[0], cy - p[1]);
        const s = await page.evaluate((q) => window.__viewer!.viewer.toScreen(q as [number, number, number]), [p[0] + ((cx - p[0]) / l) * 8, p[1] + ((cy - p[1]) / l) * 8, z]);
        check(s, 'corner off screen');
        const [x, y] = await toPage(page, s);
        await page.mouse.move(x, y);
        await page.mouse.click(x, y);
        await until(page, `ruler point ${i + 1}`, (k) => !!(window.__viewer!.viewer as Any).__internals().ruler[k], i ? 'b' : 'a');
      }
      const got = await page.evaluate(() => {
        const r = (window.__viewer!.viewer as Any).__internals().ruler;
        return { a: [r.a.x, r.a.y, r.a.z], b: [r.b.x, r.b.y, r.b.z], text: document.querySelector('.hv-measure')?.textContent ?? '' };
      });
      check(Math.hypot(got.a[0] - a[0], got.a[1] - a[1]) < 1, `first point ${got.a} did not snap to corner ${a}`);
      check(Math.hypot(got.b[0] - b[0], got.b[1] - b[1]) < 1, `second point ${got.b} did not snap to corner ${b}`);
      check(Math.abs(num(got.text) - (Math.abs(got.a[2] - got.b[2]) < 0.01 ? known : NaN)) <= 0.5, `readout '${got.text}' is not ≈ ${known.toFixed(1)} cm`);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async inset() {
    const c = await open({ ui: true });
    const { page } = c;
    try {
      const canvas = page.locator('.inset canvas');
      const box = await canvas.boundingBox();
      check(box && box.width > 20, 'plan inset not shown');
      const want = await page.evaluate(() => window.__viewer!.viewer.rooms().filter((r) => !r.outdoor && r.levelId === window.__viewer!.viewer.currentLevel()));
      // Find a room by its hover title, then click it.
      let hit: { x: number; y: number; id: string } | null = null;
      for (let y = box.y + 4; y < box.y + box.height && !hit; y += 8) {
        for (let x = box.x + 4; x < box.x + box.width && !hit; x += 8) {
          await page.mouse.move(x, y);
          const title = await canvas.getAttribute('title');
          const r = want.find((w) => w.name === title && w.id !== ROOM);
          if (r) hit = { x, y, id: r.id };
        }
      }
      check(hit, 'no room found under the pointer in the plan inset');
      await page.mouse.click(hit.x, hit.y);
      await until(page, `entering ${hit.id} from the inset`, (id) => window.__viewer!.viewer.currentRoom() === id, hit.id);
      await idle(page);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'phone-menu'() {
    const c = await open({ ui: true, phone: true });
    const { page } = c;
    try {
      const menu = page.locator('.tb-menu');
      check(await menu.isVisible(), 'no menu button on a phone');
      const ruler = page.locator('.tb-btn.ruler');
      check(!(await ruler.isVisible()), 'toolbar not collapsed on a phone');
      const mb = (await menu.boundingBox())!;
      await c.tap(mb.x + mb.width / 2, mb.y + mb.height / 2);
      await until(page, 'menu open', () => document.querySelector('.tb-menu')?.getAttribute('aria-expanded') === 'true', null);
      await ruler.waitFor({ state: 'visible', timeout: 5000 });
      const rb = (await ruler.boundingBox())!;
      await c.tap(rb.x + rb.width / 2, rb.y + rb.height / 2);
      await until(page, 'ruler on from the phone menu', () => window.__viewer!.viewer.state().ruler, null);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'notes-place'() {
    const c = await open({});
    const { page } = c;
    try {
      await listen(page);
      const rs = roofSpot();
      const rw = house.openings.find((o: Any) => o.roof === rs.roof.id);
      const rf = roofOf(rs.roof);
      const rc = rf.local([rw.at[0], rw.at[1], rf.zAt(rw.at[0], rw.at[1])]);
      const roofWindow: Spot = { anchor: { element: rw.id, side: 'top', x: rw.width / 2, y: rw.length / 2 }, point: rf.at(rc[0], rc[1]), normal: rf.n };
      const wall = outsideWallSpot();
      for (const [what, spot, depth] of [
        ['a wall', wall, 0],
        ['a window', windowSpot(), yWall(yOpening(WINDOW).wall).thickness],
        ['a roof', rs, 0],
        ['a roof window', roofWindow, rs.roof.thickness],
      ] as [string, Spot, number][]) {
        // An opening's face lies behind its host's: straight on, the spot does not shift on it.
        const r = await place(c, await lookAt(page, spot, depth ? 0 : 0.25), false);
        checkAnchor(what, r, spot.anchor);
        await checkPoint(page, what, r.anchor, spot, depth);
        await clickTag(c, r.anchor, false);
      }

      // A floor: standing in the room, the floor ahead. Placing does not walk there.
      await page.evaluate((room) => window.__viewer!.viewer.enterRoom(room, { animate: false }), ROOM);
      await idle(page);
      const t = await floorAhead(page);
      check(t, 'no floor ahead of the camera');
      const onSlab = (s: Any, p: number[]) => inRing(p, s.outline) && !(s.holes ?? []).some((h: number[][]) => inRing(p, h));
      const floor = house.slabs.find((s: Any) => s.level === L0 && Math.abs(levelZ(s.level) + s.top - t.point[2]) < 1 && onSlab(s, t.point));
      check(floor, `no slab of ${L0} under ${t.point}`);
      const before = await cameraAt(page);
      const r = await place(c, await toPage(page, t.screen), false);
      checkAnchor('a floor', r, { element: floor.id, side: 'top', x: t.point[0], y: t.point[1] });
      check(Math.hypot(...(await cameraAt(page)).map((v, k) => v - before[k])) < 1, 'placing walked');
      await clickTag(c, r.anchor, false);

      // A ceiling: from where the room is entered, looking up at the underside right above its middle.
      const info = await page.evaluate((room) => window.__viewer!.viewer.rooms().find((x) => x.id === room)!, ROOM);
      const mid = info.anchor;
      const ceiling = house.slabs
        .filter((s: Any) => levelZ(s.level) + s.top - s.thickness > mid[2] + 100 && onSlab(s, mid))
        .sort((a: Any, b: Any) => a.top - a.thickness + levelZ(a.level) - (b.top - b.thickness + levelZ(b.level)))[0];
      check(ceiling, `no slab above the middle of ${ROOM}`);
      const under: V3 = [mid[0], mid[1], levelZ(ceiling.level) + ceiling.top - ceiling.thickness];
      await page.evaluate((p) => {
        const v = window.__viewer!.viewer as Any;
        const { nav } = v.__internals();
        nav.setPose({ position: nav.position.clone(), target: nav.position.clone().set(p[0], p[1], p[2]), fov: nav.perspective.fov }, 'look');
      }, under);
      await idle(page);
      const s = await page.evaluate((p) => window.__viewer!.viewer.toScreen(p), under);
      check(s, 'ceiling spot off screen');
      const rr = await place(c, await toPage(page, s), false);
      checkAnchor('a ceiling', rr, { element: ceiling.id, side: 'underside', x: mid[0], y: mid[1] });
      await clickTag(c, rr.anchor, false);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'notes-place-phone'() {
    const c = await open({ phone: true });
    const { page } = c;
    try {
      await listen(page);
      const spot = outsideWallSpot();
      const r = await place(c, await lookAt(page, spot), true);
      checkAnchor('a wall, by touch', r, spot.anchor);
      await clickTag(c, r.anchor, true);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'notes-no-anchor'() {
    const c = await open({});
    const { page } = c;
    try {
      await listen(page);
      // The sky.
      let r = await place(c, await toPage(page, [5, 5]), false);
      check(r.anchor === null && r.reason === 'nothing', `the sky placed ${JSON.stringify(r)}`);
      check(typeof r.message === 'string' && r.message.length > 0, 'no word on why nothing was placed');

      // A roof's eave: its end face, not its top.
      const rs = roofSpot();
      const o = rs.roof.outline;
      const low = Math.min(...o.map((p: number[]) => p[2]));
      const i = o.findIndex((p: number[], k: number) => p[2] === low && o[(k + 1) % o.length][2] === low);
      const f = roofOf(rs.roof);
      const a = o[i];
      const b = o[(i + 1) % o.length];
      const centre = [0, 1, 2].map((k) => (a[k] + b[k]) / 2 - (f.n[k] * rs.roof.thickness) / 2) as V3;
      const out = Math.hypot(f.s[0], f.s[1]);
      const at = await lookAt(page, { anchor: { element: rs.roof.id, side: 'eave', x: 0, y: 0 }, point: centre, normal: [-f.s[0] / out, -f.s[1] / out, 0] });
      r = await place(c, at, false);
      check(r.anchor === null && r.reason === 'edge', `the eave of ${rs.roof.id} placed ${JSON.stringify(r)}`);

      // A stair's tread, from above the level it rises from: there nothing is ghosted.
      await page.evaluate(() => {
        const v = window.__viewer!.viewer as Any;
        const { built } = v.__internals();
        const e = built.elements.find((x: Any) => x.stair);
        v.setView(`plan-${built.levels[e.levelIndex].id}`);
      });
      await idle(page);
      const tread = await page.evaluate(() => {
        const v = window.__viewer!.viewer as Any;
        const { built, walker } = v.__internals();
        const e = built.elements.find((x: Any) => x.stair);
        const [p0, p1] = e.stair.path;
        const l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        const d = [(p1[0] - p0[0]) / l, (p1[1] - p0[1]) / l];
        const z = e.stair.bottom;
        for (let t = 20; t < l; t += 10) {
          const s = v.toScreen([p0[0] + d[0] * t, p0[1] + d[1] * t, z + ((e.stair.top - z) * t) / (l * 2)]);
          if (!s) continue;
          for (const dy of [0, 4, -4, 8, -8]) if (walker.pick(s[0], s[1] + dy)?.stair?.built.id === e.id) return [s[0], s[1] + dy] as [number, number];
        }
        return null;
      });
      check(tread, 'no stair tread on screen');
      await idle(page);
      r = await place(c, await toPage(page, tread), false);
      check(r.anchor === null && r.reason === 'stair', `a stair placed ${JSON.stringify(r)}`);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'notes-lost'() {
    const c = await open({});
    const { page } = c;
    try {
      await listen(page);
      const wall = outsideWallSpot();
      const win = windowSpot();
      const host = yWall(yOpening(WINDOW).wall);
      const holed = house.slabs.find((s: Any) => s.holes?.length);
      const hole: number[][] = holed.holes[0];
      const hc = [0, 1].map((k) => hole.reduce((acc, p) => acc + p[k], 0) / hole.length);
      check(inRing(hc, hole), `the middle of ${holed.id}'s hole is not in it`);
      const notes = [
        { id: 'ok', anchor: wall.anchor },
        { id: 'gone', anchor: { ...wall.anchor, element: `${wall.anchor.element}-gone` } },
        { id: 'in-opening', anchor: { element: host.id, side: win.anchor.side, x: yOpening(WINDOW).offset + win.anchor.x, y: win.point[2] - wallOf(host).baseZ } },
        { id: 'past-end', anchor: { ...wall.anchor, x: wallOf(yWall(wall.anchor.element)).len + 30 } },
        { id: 'in-hole', anchor: { element: holed.id, side: 'top', x: hc[0], y: hc[1] } },
      ].map((n) => ({ ...n, colour: '#1971c2' }));
      await page.evaluate((list) => window.__viewer!.viewer.setNotes(list as Any), notes);
      await idle(page);
      const got = await page.evaluate(() => ({
        lost: window.__viewer!.viewer.lostNotes(),
        event: (window as Any).__events.noteslost.at(-1),
        shown: (window.__viewer!.viewer as Any).__internals().notes.tags.filter((t: Any) => t.sprite.visible).map((t: Any) => t.note.id),
      }));
      const want = ['gone', 'in-opening', 'past-end', 'in-hole'];
      check(JSON.stringify(got.lost) === JSON.stringify(want), `lost ${got.lost}, not ${want}`);
      check(JSON.stringify(got.event) === JSON.stringify(want), `noteslost said ${got.event}`);
      check(JSON.stringify(got.shown) === '["ok"]', `tags drawn for ${got.shown}`);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'notes-follow-wall'() {
    const c = await open({});
    const { page } = c;
    try {
      // The longest interior wall of the ground floor without openings, at its middle.
      const walls = house.walls.filter((w: Any) => w.level === L0 && (w.kind ?? 'interior') === 'interior' && !house.openings.some((o: Any) => o.wall === w.id));
      const wall = [...walls].sort((a: Any, b: Any) => wallOf(b).len - wallOf(a).len)[0];
      const f = wallOf(wall);
      const anchor = wallSpot(wall, 'left', f.len / 2, 100).anchor;
      const shift = [f.nrm[0] * 10, f.nrm[1] * 10];
      const grow = [-f.dir[0] * 20, -f.dir[1] * 20];
      const p0 = await page.evaluate((a) => {
        const v = window.__viewer!.viewer as Any;
        v.setNotes([{ id: 'n', anchor: a, colour: '#2f9e44' }]);
        return v.anchorPoint(a);
      }, anchor);
      check(p0, `${wall.id}'s middle is lost on the house as written`);
      // The house with the wall's ends at `from` and `to`; the tag is read once a frame has drawn it.
      const edited = async (from: number[], to: number[]) => {
        await page.evaluate(
          ([id, a, b]) => {
            const v = window.__viewer!.viewer as Any;
            const h = structuredClone(v.__internals().house);
            Object.assign(h.walls.find((w: Any) => w.id === id), { from: a, to: b });
            v.setHouse(h);
          },
          [wall.id, from, to] as [string, number[], number[]],
        );
        await idle(page);
        return page.evaluate((a) => {
          const v = window.__viewer!.viewer as Any;
          return { p: v.anchorPoint(a), lost: v.lostNotes(), shown: v.__internals().notes.tags[0].sprite.visible };
        }, anchor);
      };
      const plus = (p: number[], d: number[]) => [p[0] + d[0], p[1] + d[1]];
      for (const [what, from, to, d] of [
        ['moved 10 cm across', plus(wall.from, shift), plus(wall.to, shift), shift],
        ['lengthened 20 cm at its from end', plus(wall.from, grow), wall.to, grow],
      ] as [string, number[], number[], number[]][]) {
        const r = await edited(from, to);
        check(r.p && r.lost.length === 0, `${wall.id} ${what}: the note is lost`);
        const off = [r.p[0] - p0[0] - d[0], r.p[1] - p0[1] - d[1], r.p[2] - p0[2]];
        check(Math.hypot(...off) < 0.5, `${wall.id} ${what}: the note moved by ${[0, 1, 2].map((k) => (r.p[k] - p0[k]).toFixed(1))}`);
        check(r.shown, `${wall.id} ${what}: no tag drawn`);
      }
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'notes-views'() {
    const c = await open({});
    const { page } = c;
    try {
      const arrived = (want: Any) =>
        until(page, `the camera at ${JSON.stringify(want)}`, (w) => {
          const v = window.__viewer!.viewer as Any;
          const n = v.__internals().nav;
          const cam = v.camera();
          const near = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1;
          return !n.flying && near(cam.position, w.eye) && near(cam.target, w.target);
        }, want);

      // Standing in a room: back in that room, looking around.
      const room = await page.evaluate((r) => {
        const v = window.__viewer!.viewer;
        v.enterRoom(r, { animate: false });
        const saved = v.currentView();
        v.goHome({ animate: false });
        v.flyToView(saved);
        return saved;
      }, ROOM);
      check(room.standing, 'a view in a room is not standing');
      await arrived(room);
      let st = await page.evaluate(() => ({ room: window.__viewer!.viewer.currentRoom(), cam: window.__viewer!.viewer.camera() }));
      check(st.room === ROOM && st.cam.mode === 'look', `back from a view in ${ROOM}: in ${st.room}, ${st.cam.mode}`);

      // A drawing and a cut-away level: back in perspective, down the same line of sight, nothing cut away.
      for (const view of ['elev-bottom', `cut-${L0}`]) {
        const saved = await page.evaluate((name) => {
          const v = window.__viewer!.viewer;
          v.setView(name);
          const s = v.currentView();
          const f = v.camera();
          v.goHome({ animate: false });
          v.flyToView(s);
          return { ...s, line: [0, 1, 2].map((k) => f.target[k] - f.position[k]) };
        }, view);
        check(!saved.standing, `${view} saved as standing`);
        await arrived(saved);
        st = await page.evaluate(() => ({ room: null, cam: window.__viewer!.viewer.camera(), state: window.__viewer!.viewer.state() } as Any));
        const line = [0, 1, 2].map((k) => st.cam.target[k] - st.cam.position[k]);
        const cos = line.reduce((acc, v, k) => acc + v * saved.line[k], 0) / Math.hypot(...line) / Math.hypot(...saved.line);
        check(st.cam.projection === 'perspective' && (st as Any).state.level === null, `back from ${view}: ${st.cam.projection}, level ${(st as Any).state.level}`);
        check(cos > 0.9999, `back from ${view} along another line of sight`);
      }

      // No saved view: in front of the note's face, looking at its spot.
      const spot = outsideWallSpot();
      const r = await page.evaluate((a) => {
        const v = window.__viewer!.viewer;
        return { ok: v.flyToAnchor(a as Any), lost: v.flyToAnchor({ ...(a as Any), element: 'no-such-element' }) };
      }, spot.anchor);
      check(r.ok && !r.lost, `flyToAnchor answered ${JSON.stringify(r)}`);
      await until(page, 'the flight to the spot', () => !(window.__viewer!.viewer as Any).__internals().nav.flying, null);
      const cam = await page.evaluate(() => window.__viewer!.viewer.camera());
      const front = [0, 1, 2].reduce((acc, k) => acc + (cam.position[k] - spot.point[k]) * spot.normal[k], 0);
      check(Math.hypot(...cam.target.map((v, k) => v - spot.point[k])) < 1, `looking at ${cam.target}, not the spot ${spot.point}`);
      check(front > 100 && cam.mode === 'orbit', `the camera ${front.toFixed(0)} cm in front of the face, ${cam.mode}`);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'ruler-ends-placing'() {
    const c = await open({ ui: true });
    const { page } = c;
    try {
      // Placing a note, the toolbar's Ruler ends placing: the site's notes panel takes its placing bar down on that.
      await page.evaluate(() => {
        const w = window as Any;
        w.__states = [];
        window.__viewer!.viewer.on('statechange', (s) => w.__states.push(s));
        window.__viewer!.viewer.setPlacing(true);
      });
      await until(page, 'placing on', () => (window as Any).__states.at(-1)?.placing === true, null);
      await page.click('.tb-btn.ruler');
      await until(page, 'a statechange with the ruler on', () => (window as Any).__states.at(-1)?.ruler === true, null);
      const s = await page.evaluate(() => (window as Any).__states.at(-1));
      check(s.placing === false, 'the ruler turned on, and the statechange says placing still');
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'measure-pin'() {
    const c = await open({ ui: true, view: `plan-${L0}` });
    const { page } = c;
    try {
      await page.evaluate(() => {
        const w = window as Any;
        w.__measures = [];
        window.__viewer!.viewer.on('measure', (m) => w.__measures.push(m));
      });
      await page.click('.tb-btn.ruler');
      await until(page, 'ruler on', () => window.__viewer!.viewer.state().ruler, null);
      // Two corners of the stand-in room, at its floor: each pinned to a face it lies on.
      const ring: number[][] = yRoom(ROOM).outline;
      const z = yRoom(ROOM).floor ?? 0;
      const cx = ring.reduce((acc, p) => acc + p[0], 0) / ring.length;
      const cy = ring.reduce((acc, p) => acc + p[1], 0) / ring.length;
      for (const p of [ring[0], ring[1]]) {
        const l = Math.hypot(cx - p[0], cy - p[1]);
        const s = await page.evaluate((q) => window.__viewer!.viewer.toScreen(q as V3), [p[0] + ((cx - p[0]) / l) * 8, p[1] + ((cy - p[1]) / l) * 8, z]);
        check(s, 'corner off screen');
        const [x, y] = await toPage(page, s);
        await page.mouse.move(x, y);
        await page.mouse.click(x, y);
        await page.waitForTimeout(400);
      }
      await until(page, 'a measure event', () => (window as Any).__measures.at(-1)?.pins, null);
      const m = await page.evaluate(() => {
        const v = window.__viewer!.viewer;
        const got = v.measurement()!;
        return { got, event: (window as Any).__measures.at(-1), at: got.pins.map((p) => (p.anchor ? v.anchorPoint(p.anchor) : null)) };
      });
      check(JSON.stringify(m.got) === JSON.stringify(m.event), 'measurement() is not what the measure event said');
      for (const [i, end] of [m.got.a, m.got.b].entries()) {
        const pinned = m.got.pins[i];
        check(pinned.anchor, `end ${i + 1} at ${end.map((v) => v.toFixed(1))} pinned to nothing (${(pinned as Any).reason})`);
        check(m.at[i] && Math.hypot(...[0, 1, 2].map((k) => m.at[i]![k] - end[k])) < 0.5, `end ${i + 1} is pinned at ${m.at[i]}, not at ${end}`);
      }
      // A third pick starts a new measurement: the old one goes.
      const [x0, y0] = await toPage(page, (await page.evaluate((q) => window.__viewer!.viewer.toScreen(q as V3), [cx, cy, z]))!);
      await page.mouse.click(x0, y0);
      await until(page, 'the measurement gone', () => (window as Any).__measures.at(-1) === null && window.__viewer!.viewer.measurement() === null, null);

      // An end on a stair's tread pins to nothing, and says so: from above the tread, close,
      // the ruler started again.
      await page.click('.tb-btn.ruler');
      await page.click('.tb-btn.ruler');
      const tread = await page.evaluate(() => {
        const v = window.__viewer!.viewer as Any;
        const { built, nav } = v.__internals();
        const e = built.elements.find((x: Any) => x.stair);
        const [p0, p1] = e.stair.path;
        const at = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, e.stair.bottom];
        nav.setPose({ position: nav.position.clone().set(at[0] - 60, at[1] - 60, at[2] + 320), target: nav.position.clone().set(at[0], at[1], at[2]), fov: 40 }, 'orbit');
        return { id: e.id as string };
      });
      await idle(page);
      // On a grid over the view, clear of the toolbar and the inset: a tread the ruler takes
      // as its surface, and a wall or a slab beside it.
      const spots = await page.evaluate(({ id }) => {
        const v = window.__viewer!.viewer as Any;
        const { ruler, built } = v.__internals();
        const kind = new Map(built.elements.map((e: Any) => [e.id, e.kind]));
        let tread: [number, number] | null = null;
        let other: [number, number] | null = null;
        for (let j = 0; j < 40; j++)
          for (let i = 0; i < 40; i++) {
            const at: [number, number] = [innerWidth * (0.2 + (0.5 * (i + 0.5)) / 40), innerHeight * (0.2 + (0.5 * (j + 0.5)) / 40)];
            const s = ruler.snap(at[0], at[1]);
            if (s?.kind !== 'surface') continue;
            if (s.element === id) tread ??= at;
            else if (['wall', 'slab'].includes(kind.get(s.element) as string)) other ??= at;
          }
        return { tread, other };
      }, tread);
      check(spots.tread && spots.other, `no tread of ${tread.id} the ruler takes as its surface, or no wall or slab beside it`);
      await page.mouse.click(...(await toPage(page, spots.other)));
      await page.waitForTimeout(400);
      await page.mouse.click(...(await toPage(page, spots.tread)));
      await until(page, 'a measure event', () => (window as Any).__measures.at(-1)?.pins, null);
      const stair = await page.evaluate(() => window.__viewer!.viewer.measurement()!.pins[1]);
      check(stair.anchor === null && stair.reason === 'stair' && stair.message.length > 0, `an end on ${tread.id} pinned ${JSON.stringify(stair)}`);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'measure-opening'() {
    const c = await open({ ui: true });
    const { page } = c;
    try {
      await page.evaluate(() => {
        const w = window as Any;
        w.__measures = [];
        window.__viewer!.viewer.on('measure', (m) => w.__measures.push(m));
      });
      // The widest door of the ground floor with opaque leaves, measured across the top of its
      // leaves from outside, seen from below its head: each corner, set back behind the frame's
      // head, pinned to the door where it is.
      const door = [...house.openings].filter((o: Any) => o.type === 'door' && !o.glazed && o.wall && yWall(o.wall).level === L0).sort((a: Any, b: Any) => b.width - a.width)[0];
      const host = yWall(door.wall);
      const f = wallOf(host);
      const seen = wallSpot(host, outside(host), door.offset + door.width / 2, (door.sill ?? 0) - (host.base ?? 0) + door.height - 50);
      await lookAt(page, seen, 0, 350);
      await page.click('.tb-btn.ruler');
      await until(page, 'ruler on', () => window.__viewer!.viewer.state().ruler, null);
      // The top corners of the leaves' face seen, from the drawn lines, the first nearest the wall's from end.
      const corners = await page.evaluate(
        ([id, n, d]) => {
          const e = (window.__viewer!.viewer as Any).__internals().built.elements.find((x: Any) => x.id === id);
          const q: number[] = e.parts.find((p: Any) => p.role === 'leaf').geometry.edges;
          const pts: V3[] = [];
          for (let i = 0; i < q.length; i += 3) pts.push([q[i], q[i + 1], q[i + 2]]);
          const out = (p: V3) => p[0] * n[0] + p[1] * n[1];
          const front = Math.max(...pts.map(out));
          const top = Math.max(...pts.map((p) => p[2]));
          const on = pts.filter((p) => Math.abs(out(p) - front) < 0.01 && Math.abs(p[2] - top) < 0.01).sort((a, b) => a[0] * d[0] + a[1] * d[1] - (b[0] * d[0] + b[1] * d[1]));
          return [on[0], on.at(-1)!];
        },
        [door.id, seen.normal, f.dir] as [string, V3, number[]],
      );
      // Pointed at 2 cm inside each corner, on the leaf.
      for (const [i, p] of corners.entries()) {
        const k = i === 0 ? 2 : -2;
        const s = await page.evaluate((q) => window.__viewer!.viewer.toScreen(q as V3), [p[0] + f.dir[0] * k, p[1] + f.dir[1] * k, p[2] - 2]);
        check(s, `${door.id}'s leaf corner off screen`);
        await page.mouse.click(...(await toPage(page, s)));
      }
      await until(page, 'a measure event', () => (window as Any).__measures.at(-1)?.pins, null);
      const m = await page.evaluate(() => {
        const v = window.__viewer!.viewer;
        const got = v.measurement()!;
        return { got, at: got.pins.map((p) => (p.anchor ? v.anchorPoint(p.anchor) : null)) };
      });
      const f1 = (p: number[]) => p.map((v) => v.toFixed(1)).join(',');
      for (const [i, end] of [m.got.a, m.got.b].entries()) {
        const pinned = m.got.pins[i] as Any;
        check(Math.hypot(...[0, 1, 2].map((k) => end[k] - corners[i][k])) < 0.1, `end ${i + 1} snapped to ${f1(end)}, not ${door.id}'s leaf corner ${f1(corners[i])}`);
        check(pinned.anchor?.element === door.id, `end ${i + 1}, ${door.id}'s leaf corner ${f1(end)}, pinned to ${pinned.anchor ? pinned.anchor.element : `nothing (${pinned.reason})`}`);
        check(m.at[i] && Math.hypot(...[0, 1, 2].map((k) => m.at[i]![k] - end[k])) < 0.5, `end ${i + 1} is pinned at ${m.at[i]}, not at ${f1(end)}`);
      }
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'measure-window'() {
    const c = await open({ ui: true });
    const { page } = c;
    try {
      await page.evaluate(() => {
        const w = window as Any;
        w.__measures = [];
        window.__viewer!.viewer.on('measure', (m) => w.__measures.push(m));
      });
      // The window with the most panels, measured with the ruler from outside, from above and
      // from the way its wall runs: each end on a line of the frame through the window's depth,
      // where the glass meets it, at the bottom of a pane's first side; pinned to the window there.
      const host = yWall(yOpening(WINDOW).wall);
      const f = wallOf(host);
      const ends = await page.evaluate(
        ([id, n, d]) => {
          const e = (window.__viewer!.viewer as Any).__internals().built.elements.find((x: Any) => x.id === id);
          const at = (q: number[], i: number): V3 => [q[i], q[i + 1], q[i + 2]];
          const depth = (p: V3) => p[0] * n[0] + p[1] * n[1];
          const g: number[] = e.parts.find((p: Any) => p.role === 'glass').geometry.positions;
          const glass: V3[] = [];
          for (let i = 0; i < g.length; i += 3) glass.push(at(g, i));
          const z = depth(glass[0]);
          const q: number[] = e.parts.find((p: Any) => p.role === 'frame').geometry.edges;
          const pts: V3[] = [];
          for (let i = 0; i < q.length; i += 6) {
            const [a, b] = [at(q, i), at(q, i + 3)];
            const t = (z - depth(a)) / (depth(b) - depth(a));
            if (!(t > 0 && t < 1)) continue;
            const p: V3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
            if (glass.some((v) => Math.hypot(v[0] - p[0], v[1] - p[1], v[2] - p[2]) < 0.01)) pts.push(p);
          }
          const bottom = Math.min(...pts.map((p) => p[2]));
          const along = (p: V3) => p[0] * d[0] + p[1] * d[1];
          const row = pts.filter((p) => Math.abs(p[2] - bottom) < 0.01).sort((a, b) => along(a) - along(b));
          // Along the wall the bottom corners go a pane's first side, its last, the next pane's first.
          return row.length >= 4 ? [row[0], row[2]] : null;
        },
        [WINDOW, f.nrm, f.dir] as [string, number[], number[]],
      );
      check(ends, `${WINDOW} has no two panes whose glass meets a line of its frame through its depth`);
      const out = windowSpot().normal;
      const mid: V3 = [(ends[0][0] + ends[1][0]) / 2, (ends[0][1] + ends[1][1]) / 2, (ends[0][2] + ends[1][2]) / 2];
      await lookAt(page, { anchor: { element: WINDOW, side: 'outside', x: 0, y: 0 }, point: mid, normal: [out[0] + f.dir[0] * 0.8, out[1] + f.dir[1] * 0.8, 0] }, 0.5, 150);
      await page.click('.tb-btn.ruler');
      await until(page, 'ruler on', () => window.__viewer!.viewer.state().ruler, null);
      const f1 = (p: number[]) => p.map((v) => v.toFixed(1)).join(',');
      for (const end of ends) {
        // Where on screen the ruler snaps to that point of the line.
        const s = await page.evaluate((p) => {
          const v = window.__viewer!.viewer as Any;
          const o = v.toScreen(p);
          if (!o) return null;
          let best: { at: [number, number]; d: number } | null = null;
          for (let dy = -8; dy <= 8; dy++)
            for (let dx = -8; dx <= 8; dx++) {
              const at: [number, number] = [Math.round(o[0]) + dx, Math.round(o[1]) + dy];
              const sn = v.__internals().ruler.snap(at[0], at[1]);
              if (sn?.kind !== 'edge') continue;
              const d = Math.hypot(sn.point.x - p[0], sn.point.y - p[1], sn.point.z - p[2]);
              if (!best || d < best.d) best = { at, d };
            }
          return best && best.d < 0.25 ? best.at : null;
        }, end);
        check(s, `the ruler snaps nowhere to ${WINDOW}'s frame line at ${f1(end)}`);
        await page.mouse.click(...(await toPage(page, s)));
      }
      await until(page, 'a measure event', () => (window as Any).__measures.at(-1)?.pins, null);
      const m = await page.evaluate(() => {
        const v = window.__viewer!.viewer;
        const got = v.measurement()!;
        return { got, at: got.pins.map((p) => (p.anchor ? v.anchorPoint(p.anchor) : null)) };
      });
      for (const [i, end] of [m.got.a, m.got.b].entries()) {
        const pinned = m.got.pins[i] as Any;
        check(Math.hypot(...[0, 1, 2].map((k) => end[k] - ends[i][k])) < 0.25, `end ${i + 1} snapped to ${f1(end)}, not ${WINDOW}'s frame line at ${f1(ends[i])}`);
        check(pinned.anchor?.element === WINDOW, `end ${i + 1}, on ${WINDOW}'s frame line at ${f1(end)}, pinned to ${pinned.anchor ? pinned.anchor.element : `nothing (${pinned.reason})`}`);
        check(m.at[i] && Math.hypot(...[0, 1, 2].map((k) => m.at[i]![k] - end[k])) < 0.5, `end ${i + 1} is pinned at ${m.at[i]}, not at ${f1(end)}`);
      }
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async 'measure-saved'() {
    const c = await open({});
    const { page } = c;
    try {
      await listen(page);
      // Along the outside wall's longest free stretch, 100 cm up, its middle third apart.
      const wall = outsideWallSpot();
      const w = yWall(wall.anchor.element);
      const near = wallSpot(w, wall.anchor.side as 'left' | 'right', wall.anchor.x - 60, 100);
      const far = wallSpot(w, wall.anchor.side as 'left' | 'right', wall.anchor.x + 60, 160);
      const length = Math.hypot(...[0, 1, 2].map((k) => far.point[k] - near.point[k]));
      const at = await lookAt(page, wall);
      await page.evaluate(([a, b]) => window.__viewer!.viewer.setNotes([{ id: 'm', anchor: a, farEnd: b, colour: '#2f9e44' }] as Any), [near.anchor, far.anchor]);
      await idle(page);
      const drawn = await page.evaluate(() => {
        const v = window.__viewer!.viewer as Any;
        const notes = v.__internals().notes;
        const t = notes.tags[0];
        const label = [...notes.labels.entries()].find(([, l]: Any) => l.material === t.sprite.material)?.[0];
        const pos = t.sprite.position;
        return { visible: [t.sprite, t.line, ...t.dots].map((o: Any) => o.visible), label, screen: v.toScreen([pos.x, pos.y, pos.z]), colour: t.line.material.color.getHexString() };
      });
      check(drawn.visible.every(Boolean), `the saved measurement is drawn in part: ${drawn.visible}`);
      check(drawn.label?.startsWith(`≈ ${Math.round(length)} cm|`), `its label reads ${drawn.label}, not ≈ ${Math.round(length)} cm`);
      check(drawn.colour === '2f9e44', `its line is #${drawn.colour}`);
      check(drawn.screen && Math.hypot(drawn.screen[0] - at[0], drawn.screen[1] - at[1]) < 400, 'its label is not near the wall');

      // Its label is its tag.
      const [lx, ly] = await toPage(page, drawn.screen!);
      await page.mouse.click(lx, ly);
      await until(page, 'the label click', () => (window as Any).__events.noteclick.at(-1) === 'm', null);

      // Flown to: both ends in sight.
      await page.evaluate(([a, b]) => window.__viewer!.viewer.flyToMeasurement(a as Any, b as Any), [near.anchor, far.anchor]);
      await until(page, 'the flight to the measurement', () => !(window.__viewer!.viewer as Any).__internals().nav.flying, null);
      await idle(page);
      const seen = await page.evaluate(([a, b]) => [a, b].map((p) => window.__viewer!.viewer.toScreen(p as V3)), [near.point, far.point]);
      for (const s of seen) check(s && s[0] > 0 && s[1] > 0 && s[0] < DESKTOP.width && s[1] < DESKTOP.height, `an end off screen after the flight: ${s}`);

      // Lost when either end is.
      for (const [what, b] of [
        ['its far end on an element that is gone', { ...far.anchor, element: `${far.anchor.element}-gone` }],
        ["its far end past the wall's end", { ...far.anchor, x: wallOf(w).len + 30 }],
      ] as [string, Any][]) {
        await page.evaluate(([a, bb]) => window.__viewer!.viewer.setNotes([{ id: 'm', anchor: a, farEnd: bb, colour: '#2f9e44' }] as Any), [near.anchor, b]);
        await idle(page);
        const got = await page.evaluate(() => {
          const v = window.__viewer!.viewer as Any;
          const t = v.__internals().notes.tags[0];
          return { lost: v.lostNotes(), event: (window as Any).__events.noteslost.at(-1), visible: [t.sprite, t.line, ...t.dots].some((o: Any) => o.visible) };
        });
        check(JSON.stringify(got.lost) === '["m"]' && JSON.stringify(got.event) === '["m"]', `${what}: lost ${got.lost}, noteslost ${got.event}`);
        check(!got.visible, `${what}: still drawn`);
      }
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },

  async fade() {
    const c = await open({ view: `cut-${L0}` });
    const { page } = c;
    try {
      // Watch the fades frame by frame while a room is entered (double-click on its floor).
      await page.evaluate(() => {
        const m = (window.__viewer!.viewer as Any).__internals().model;
        (window as Any).__sawFade = false;
        const watch = () => {
          for (const v of m.elements.values()) if (v.mix > 0 && v.mix < 1) (window as Any).__sawFade = true;
          if (!(window as Any).__sawFade) requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
      });
      const spot = await page.evaluate((room) => {
        const v = window.__viewer!.viewer;
        const r = v.rooms().find((x) => x.id === room)!;
        return v.toScreen(r.anchor);
      }, ROOM);
      check(spot, 'room off screen');
      const [x, y] = await toPage(page, spot);
      await page.mouse.dblclick(x, y);
      await until(page, `entering ${ROOM} by double-click`, (id) => window.__viewer!.viewer.currentRoom() === id, ROOM);
      await idle(page);
      check(await page.evaluate(() => (window as Any).__sawFade), 'no ghost fade seen');
      const bad = await page.evaluate(() => {
        const m = (window.__viewer!.viewer as Any).__internals().model;
        const out: string[] = [];
        if (m.fading.size) out.push(`${m.fading.size} still fading`);
        for (const v of m.elements.values()) {
          if (v.state !== 'hidden' && v.mix !== (v.state === 'ghost' ? 1 : 0)) out.push(`${v.built.id} mix ${v.mix} (${v.state})`);
          if (v.fade) out.push(`${v.built.id} keeps fade materials`);
        }
        return out.slice(0, 5);
      });
      check(bad.length === 0, bad.join('; '));
      // Settled means no more frames are drawn.
      const drawn = await page.evaluate(async () => {
        const r = (window.__viewer!.viewer as Any).__internals().renderer;
        const f0 = r.info.render.frame;
        for (let i = 0; i < 20; i++) await new Promise((res) => requestAnimationFrame(res));
        return r.info.render.frame - f0;
      });
      check(drawn === 0, `${drawn} frames drawn after settling`);
      check(c.errors.length === 0, c.errors.join('\n'));
    } finally {
      await c.close();
    }
  },
};

let failed = 0;
try {
  for (const [name, fn] of Object.entries(tests)) {
    if (only && !only.includes(name)) continue;
    const t0 = Date.now();
    try {
      await fn();
      console.log(`  ok    ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    } catch (e) {
      failed++;
      const at = e instanceof Error ? (e.stack ?? '').split('\n').filter((l) => l.includes('interactions.ts')).map((l) => l.trim()).join(' < ') : '';
      console.log(`  FAIL  ${name}: ${e instanceof Error ? e.message : e}${at ? `\n        at ${at}` : ''}`);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
