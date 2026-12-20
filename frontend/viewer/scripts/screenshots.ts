/**
 * Renders the house from fixed viewpoints to PNGs, headless (Playwright Chromium on
 * SwiftShader, so no GPU is needed).
 *
 *   pnpm viewer:screenshots                 model/house.yaml if it exists, else the fixture
 *   pnpm viewer:screenshots --fixture       always the fixture
 *   pnpm viewer:screenshots --only overview,top-bg,room-keuken   any named views
 *   pnpm viewer:screenshots --room keuken   the room for the inside view
 *   pnpm viewer:screenshots --size 1600x1000 --out /tmp/shots
 *   pnpm viewer:screenshots --camera 700,-150,350 --target 720,10,270   a close-up, plan cm, z up
 *
 * Output: frontend/viewer/screenshots/NN-<view>.png. It starts its own Vite server on a free
 * port, so it runs whether or not the dev server is up.
 *
 * Views: overview (3/4 from the drawing's bottom-left); elev-bottom|right|top|left,
 * the facade facing that edge of the ground-floor drawing (orthographic, compass-free
 * because the drawing's up is not north); plan-<level>, the level cut away at the cut
 * height and seen from above (orthographic); cut-<level>, the same in 3/4; room-<id>,
 * standing in a room (default: the living room); inspect-<id>, the dimensions of the
 * window with the most panels, the longest outside wall and the room; the first stair seen
 * from above its foot through its well and the first opening inside a cladding seen from
 * outside, askew, through the hole in the panels (camera- views); ruler-<room>, a
 * measurement across that room; drawing-<level> and drawing-elevations, the underlays;
 * notes-<view>, that view with invented notes' tags on what it shows (the overview and
 * the room); measured-<room>, ruler-<room>'s measurement saved into a layer and drawn in
 * its colour; camera-x,y,z@x,y,z, a free perspective view (what --camera/--target ask for).
 */
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { claddingOverlap } from '../src/build/openings';
import { parseHouse } from '../src/house/parse';
import { isRoofOpening, type WallOpening } from '../src/house/types';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const frontend = path.resolve(root, '..');

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const outDir = path.resolve(opt('out') ?? path.join(root, 'screenshots'));
const [width, height] = (opt('size') ?? '1400x900').split('x').map(Number);
const camera = opt('camera') && `camera-${opt('camera')}@${opt('target') ?? '0,0,0'}`;
const only = opt('only')?.split(',') ?? (camera ? [] : undefined);
if (camera) only!.push(camera);

// The dev page needs no backend: the config leaves out its check for one.
process.env.SKIP_BACKEND_PROBE = 'true';
const server = await createServer({
  root: frontend,
  configFile: path.join(frontend, 'vite.config.ts'),
  logLevel: 'warn',
  clearScreen: false,
  server: { host: '127.0.0.1', port: 5199, strictPort: false, hmr: false },
});
await server.listen();
const base = server.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5199/';

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') problems.push(`console: ${m.text()}`);
  });

  const query = new URLSearchParams({ ui: '0' });
  if (flag('fixture')) query.set('house', 'fixture');
  await page.goto(`${base}viewer/?${query}`);
  await page.waitForFunction(() => window.__viewer?.ready === true, null, { timeout: 60_000 });

  const info = await page.evaluate(() => ({
    source: window.__viewer!.source,
    views: window.__viewer!.views(),
    rooms: window.__viewer!.viewer.rooms(),
    elements: window.__viewer!.viewer.elements(),
    levels: window.__viewer!.viewer.levels(),
    state: window.__viewer!.viewer.state(),
    warnings: window.__viewer!.warnings(),
  }));
  const indoor = info.rooms.filter((r) => !r.outdoor);
  const room = opt('room') ?? indoor.find((r) => /woon|wonen|living/i.test(r.id))?.id ?? indoor[0]?.id;
  // Something to measure: the window with the most panels and the longest outside wall.
  const windows = info.elements.filter((e) => e.type === 'window').sort((a, b) => (b.panels ?? 0) - (a.panels ?? 0));
  const walls = info.elements.filter((e) => e.kind === 'wall' && e.exterior).sort((a, b) => (b.length ?? 0) - (a.length ?? 0));
  // The first stair from above its foot, through its well: how its treads are drawn.
  const houseFile = path.resolve(root, info.source === 'model' ? '../../model/house.yaml' : 'fixtures/house.yaml');
  const house = parseHouse(readFileSync(houseFile, 'utf8')).house;
  const stair = house.stairs[0];
  const stairView = stair && (() => {
    const xs = stair.path.map((p) => p[0]);
    const ys = stair.path.map((p) => p[1]);
    const cx = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
    const cy = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
    return `camera-${cx - 180},${cy - 200},${stair.bottom + 330}@${cx},${cy},${stair.bottom + 90}`;
  })();
  // The first opening inside a cladding, from outside the cladding's face and to one side:
  // the hole through the panels and its reveals.
  const wallOpenings = house.openings.filter((o): o is WallOpening => !isRoofOpening(o));
  const clad = wallOpenings.flatMap((o) => wallOpenings.filter((c) => claddingOverlap(o, c) === 'inside').map((c) => ({ o, c })))[0];
  const claddingView = clad && (() => {
    const wall = house.walls.find((w) => w.id === clad.o.wall)!;
    const elevation = house.levels.find((l) => l.id === wall.level)!.elevation;
    const len = Math.hypot(wall.to[0] - wall.from[0], wall.to[1] - wall.from[1]);
    const d = [(wall.to[0] - wall.from[0]) / len, (wall.to[1] - wall.from[1]) / len];
    const out = clad.c.face === 'left' ? [-d[1], d[0]] : [d[1], -d[0]];
    const s = clad.o.offset + clad.o.width / 2;
    const at = [wall.from[0] + d[0] * s, wall.from[1] + d[1] * s, elevation + clad.o.sill + clad.o.height / 2];
    const eye = [at[0] + out[0] * 180 - d[0] * 90, at[1] + out[1] * 180 - d[1] * 90, at[2] + 40];
    return `camera-${eye.map(Math.round).join(',')}@${at.map(Math.round).join(',')}`;
  })();
  const levelsWithUnderlay = info.state.underlays.floorAvailable ? info.levels.map((l) => l.id) : [];
  const views = only ?? [
    'overview',
    'elev-bottom',
    'elev-right',
    'elev-top',
    'elev-left',
    ...info.levels.map((l) => `plan-${l.id}`),
    ...info.levels.map((l) => `cut-${l.id}`),
    ...(room ? [`room-${room}`] : []),
    ...(windows[0] ? [`inspect-${windows[0].id}`] : []),
    ...(walls[0] ? [`inspect-${walls[0].id}`] : []),
    ...(stairView ? [stairView] : []),
    ...(claddingView ? [claddingView] : []),
    ...(room ? [`inspect-${room}`, `ruler-${room}`] : []),
    ...(levelsWithUnderlay[0] ? [`drawing-${levelsWithUnderlay[0]}`] : []),
    ...(info.state.underlays.elevationAvailable ? ['drawing-elevations'] : []),
    'notes-overview',
    ...(room ? [`notes-room-${room}`, `measured-${room}`] : []),
  ];

  mkdirSync(outDir, { recursive: true });
  if (!only) for (const f of readdirSync(outDir)) if (f.endsWith('.png')) rmSync(path.join(outDir, f));

  console.log(`house: ${info.source === 'model' ? 'model/house.yaml' : 'frontend/viewer/fixtures/house.yaml'}`);
  for (const w of info.warnings) console.log(`  warning: ${w}`);
  let n = 0;
  for (const v of views) {
    n++;
    const ok = await page.evaluate((name) => window.__viewer!.show(name), v);
    if (!ok) {
      console.log(`  skipped ${v}: unknown view`);
      continue;
    }
    const file = path.join(outDir, `${String(n).padStart(2, '0')}-${v}.png`);
    await page.screenshot({ path: file });
    console.log(`  ${path.relative(process.cwd(), file)}`);
  }
  if (problems.length) {
    failed = true;
    for (const p of problems) console.error(p);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
