/**
 * Renders the house from fixed viewpoints to PNGs, headless (Playwright Chromium on
 * SwiftShader, so no GPU is needed).
 *
 *   pnpm screenshots                 model/house.yaml if it exists, else the fixture
 *   pnpm screenshots --fixture       always the fixture
 *   pnpm screenshots --only overview,top-bg,room-keuken   any named views
 *   pnpm screenshots --room keuken   the room for the inside view
 *   pnpm screenshots --size 1600x1000 --out /tmp/shots
 *
 * Output: viewer/screenshots/NN-<view>.png. It starts its own Vite server on a free
 * port, so it runs whether or not the dev server is up.
 *
 * Views: overview (3/4 from the drawing's bottom-left); elev-bottom|right|top|left,
 * the facade facing that edge of the ground-floor drawing (orthographic, compass-free
 * because the drawing's up is not north); top-<level>, each level from above with the
 * levels above it hidden; room-<id>, standing in a room (default: the living room).
 */
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const outDir = path.resolve(opt('out') ?? path.join(root, 'screenshots'));
const [width, height] = (opt('size') ?? '1400x900').split('x').map(Number);
const only = opt('only')?.split(',');

// Tells vite.config.ts that this server is local: no HMR through the public edge.
process.env.VIEWER_SCREENSHOTS = '1';
const server = await createServer({
  root,
  configFile: path.join(root, 'vite.config.ts'),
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
  await page.goto(`${base}?${query}`);
  await page.waitForFunction(() => window.__viewer?.ready === true, null, { timeout: 60_000 });

  const info = await page.evaluate(() => ({
    source: window.__viewer!.source,
    views: window.__viewer!.views(),
    rooms: window.__viewer!.viewer.rooms(),
    warnings: window.__viewer!.warnings(),
  }));
  const indoor = info.rooms.filter((r) => !r.outdoor);
  const room = opt('room') ?? indoor.find((r) => /woon|wonen|living/i.test(r.id))?.id ?? indoor[0]?.id;
  const views = only ?? [
    'overview',
    'elev-bottom',
    'elev-right',
    'elev-top',
    'elev-left',
    ...info.views.filter((v) => v.startsWith('top-')),
    ...(room ? [`room-${room}`] : []),
  ];

  mkdirSync(outDir, { recursive: true });
  if (!only) for (const f of readdirSync(outDir)) if (f.endsWith('.png')) rmSync(path.join(outDir, f));

  console.log(`house: ${info.source === 'model' ? 'model/house.yaml' : 'viewer/fixtures/house.yaml'}`);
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
