/**
 * Drives the viewer with real input — mouse, keyboard and touch (CDP) — and checks
 * what happened through `window.__viewer` and `viewer.__internals()`. Headless
 * Chromium on SwiftShader, like the screenshots.
 *
 *   pnpm viewer:interactions                    every test, against model/house.yaml
 *   pnpm viewer:interactions --only keys,ruler  some of them
 *
 * The API is only used to set a scene up (a pose, a framed element) and to find
 * where on screen to point; every action under test is an input event. Values shown
 * by the dimensions and the ruler are checked against model/house.yaml as written.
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
      // Stand at the foot of a ground-floor stair, looking up it; find a tread on screen.
      const target = await page.evaluate((level) => {
        const v = window.__viewer!.viewer as Any;
        const { built, nav, walker } = v.__internals();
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
        for (let t = 20; t < l; t += 10) {
          const s = v.toScreen([p0[0] + d[0] * t, p0[1] + d[1] * t, st.bottom + ((st.top - st.bottom) * t) / (l * 2)]);
          if (!s) continue;
          for (const dy of [0, 4, -4, 8, -8]) {
            const hit = walker.pick(s[0], s[1] + dy);
            if (hit?.stair?.built.id === e.id) return { screen: [s[0], s[1] + dy], top: st.top, id: e.id };
          }
        }
        return { screen: null, top: st.top, id: e.id };
      }, L0);
      check(target, 'no stair on the ground floor');
      check(target.screen, `stair ${target.id} not clickable from its foot`);
      await idle(page);
      const [x, y] = await toPage(page, target.screen as [number, number]);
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
