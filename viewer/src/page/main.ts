/**
 * The thin page around the viewer (phase 1): picks the house file, mounts the viewer
 * and the toolbar, reloads the house when the YAML changes, and exposes a test hook.
 *
 * URL parameters:
 *   house=fixture        use viewer/fixtures/house.yaml even when model/house.yaml exists
 *   view=<name>          start at a named view: overview, elev-bottom|right|top|left,
 *                        top-<level id>, room-<room id>
 *   room=<id>            start inside a room (same as view=room-<id>)
 *   ghost=<0..1>         ghost strength
 *   fallaway=0           do not ghost what stands between camera and focus
 *   ui=0                 hide the toolbar and hints (screenshots)
 */
import { createViewer, HouseParseError, parseHouse, type House, type Viewer } from '../index';
import * as source from './houseSource';
import { createToolbar } from './toolbar';

declare global {
  interface Window {
    __viewer?: TestHook;
  }
}

/** For scripts/screenshots.ts and the browser console. */
export interface TestHook {
  viewer: Viewer;
  source: 'model' | 'fixture';
  ready: true;
  /** Shows a named view and resolves once it is drawn. */
  show(view: string): Promise<boolean>;
  views(): string[];
  idle(): Promise<void>;
  warnings(): string[];
}

const params = new URLSearchParams(location.search);
const forceFixture = params.get('house') === 'fixture';

function pick(src: typeof source): { text: string; name: 'model' | 'fixture'; label: string } {
  if (!forceFixture && src.modelYaml !== null) return { text: src.modelYaml, name: 'model', label: 'model/house.yaml' };
  return { text: src.fixtureYaml, name: 'fixture', label: 'viewer/fixtures/house.yaml' };
}

function load(text: string): { house: House | null; error: string | null; warnings: string[] } {
  try {
    const r = parseHouse(text);
    return { house: r.house, error: null, warnings: r.warnings };
  } catch (e) {
    return { house: null, error: e instanceof HouseParseError ? e.message : String(e), warnings: [] };
  }
}

const container = document.getElementById('viewer')!;
const uiRoot = document.getElementById('ui')!;
const showUi = params.get('ui') !== '0';

let current = pick(source);
let loaded = load(current.text);
if (!loaded.house) {
  // Nothing good to show yet: fall back to the fixture so the page is never empty.
  const fb = load(source.fixtureYaml);
  loaded = { house: fb.house, error: loaded.error, warnings: [] };
}

const viewer = createViewer(container, loaded.house!, {
  ghostStrength: params.has('ghost') ? Number(params.get('ghost')) : undefined,
  fallAway: params.get('fallaway') !== '0',
});
const toolbar = showUi ? createToolbar(uiRoot, viewer) : null;
const report = (error: string | null, parseWarnings: string[]) => {
  const all = [...parseWarnings, ...viewer.warnings()];
  if (error || all.length) console.warn(`[house] ${current.label}`, error ?? '', all);
  toolbar?.showProblems(error, all, current.label);
};
report(loaded.error, loaded.warnings);

const start = params.get('view') ?? (params.get('room') ? `room-${params.get('room')}` : null);
if (start && !viewer.setView(start)) console.warn(`[viewer] unknown view '${start}'`);

window.__viewer = {
  viewer,
  source: current.name,
  ready: true,
  async show(view: string) {
    const ok = viewer.setView(view);
    await viewer.idle();
    return ok;
  },
  views: () => viewer.views(),
  idle: () => viewer.idle(),
  warnings: () => viewer.warnings(),
};

if (import.meta.hot) {
  import.meta.hot.accept('./houseSource', (mod) => {
    if (!mod) return;
    const next = pick(mod as unknown as typeof source);
    const r = load(next.text);
    current = next;
    if (window.__viewer) window.__viewer.source = next.name;
    if (r.house) {
      viewer.setHouse(r.house);
      console.info(`[house] reloaded ${next.label}`);
    }
    report(r.error, r.warnings);
  });
}
