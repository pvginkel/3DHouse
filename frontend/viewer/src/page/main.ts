/**
 * The viewer's dev page (viewer/index.html, at /viewer/ on the frontend's dev server):
 * picks the house file, mounts the viewer and the toolbar, reloads the house when the
 * YAML changes, and exposes a test hook.
 *
 * URL parameters:
 *   house=fixture        use frontend/viewer/fixtures/house.yaml even when model/house.yaml exists
 *   view=<name>          start at a named view: overview, elev-bottom|right|top|left,
 *                        plan-<level>, cut-<level>, room-<room>, inspect-<element or room>
 *
 * The test hook's show() has a few views of its own: ruler-<room>, drawing-<level>,
 * drawing-elevations, notes-<view>, any view with invented notes on what it shows, and
 * measured-<room>, ruler-<room>'s measurement saved into an invented layer.
 *   room=<id>            start inside a room (same as view=room-<id>)
 *   ghost=<0..1>         ghost strength
 *   fallaway=0           do not ghost what stands between camera and focus
 *   ui=0                 hide the toolbar, hint and plan inset (screenshots)
 */
import { createViewer, HouseParseError, parseHouse, type House, type NoteTag, type Viewer } from '../index';
import * as source from './houseSource';
import { createToolbar } from '../ui/toolbar';
import { createPlanInset } from '../ui/planInset';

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
  return { text: src.fixtureYaml, name: 'fixture', label: 'frontend/viewer/fixtures/house.yaml' };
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

let assetUrl = source.modelAssetUrl;
const viewer = createViewer(container, loaded.house!, {
  ghostStrength: params.has('ghost') ? Number(params.get('ghost')) : undefined,
  fallAway: params.get('fallaway') !== '0',
  assetUrl: (p) => assetUrl(p),
});
const toolbar = showUi ? createToolbar(uiRoot, viewer) : null;
if (showUi) createPlanInset(uiRoot, viewer);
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
    // Each view starts clean: no ruler, no drawings, no dimensions, no notes.
    viewer.setRuler(false);
    viewer.setPlacing(false);
    viewer.setUnderlays({ floor: false, elevation: false });
    viewer.showDimensions(null);
    viewer.setNotes([]);
    viewer.setOpenNote(null);
    let ok: boolean;
    const ruler = /^ruler-(.+)$/.exec(view);
    const drawing = /^drawing-(.+)$/.exec(view);
    const notes = /^notes-(.+)$/.exec(view);
    const measured = /^measured-(.+)$/.exec(view);
    if (ruler) {
      ok = measureAcross(ruler[1]);
    } else if (measured) {
      ok = measureAcross(measured[1]) && saveMeasurement();
    } else if (notes) {
      ok = viewer.setView(notes[1]);
      if (ok) {
        await viewer.idle();
        inventNotes();
      }
    } else if (drawing) {
      const elevations = drawing[1] === 'elevations';
      viewer.setUnderlays(elevations ? { elevation: true } : { floor: true });
      ok = viewer.setView(elevations ? 'elev-bottom' : `plan-${drawing[1]}`);
    } else ok = viewer.setView(view);
    await viewer.idle();
    return ok;
  },
  views: () => viewer.views(),
  idle: () => viewer.idle(),
  warnings: () => viewer.warnings(),
};

/** Frames a room and measures it corner to far corner, at floor and 120 cm up. */
function measureAcross(roomId: string): boolean {
  const info = viewer.rooms().find((r) => r.id === roomId);
  if (!info || !viewer.frame(roomId, { animate: false })) return false;
  const ring = viewer.planData(info.levelId)?.rooms.find((r) => r.id === roomId)?.rings[0];
  if (!ring) return false;
  const z = info.anchor[2];
  const a = ring[0];
  let far = ring[0];
  for (const p of ring) if (Math.hypot(p[0] - a[0], p[1] - a[1]) > Math.hypot(far[0] - a[0], far[1] - a[1])) far = p;
  viewer.measure([a[0], a[1], z], [far[0], far[1], z + 120]);
  return true;
}

/** The ruler's measurement, pinned, as a saved measurement in an invented layer's colour; the ruler off. */
function saveMeasurement(): boolean {
  const [near, far] = viewer.measurement()?.pins ?? [];
  viewer.setRuler(false);
  if (!near?.anchor || !far?.anchor) return false;
  viewer.setNotes([{ id: 'measurement', anchor: near.anchor, farEnd: far.anchor, colour: '#1971c2' }]);
  return true;
}

/**
 * Invented notes where taps on a grid over the view would place them, at most one on
 * an element and side, in three made-up layers' colours; the first is the opened one.
 */
function inventNotes(): void {
  const colours = ['#d9480f', '#1971c2', '#2f9e44'];
  const w = viewer.canvas.clientWidth;
  const h = viewer.canvas.clientHeight;
  const seen = new Set<string>();
  const notes: NoteTag[] = [];
  for (let j = 1; j < 6; j++) {
    for (let i = 1; i < 8; i++) {
      const r = viewer.anchorAt((w * i) / 8, (h * j) / 6);
      if (!r.anchor || seen.has(`${r.anchor.element}:${r.anchor.side}`) || notes.length === 8) continue;
      seen.add(`${r.anchor.element}:${r.anchor.side}`);
      notes.push({ id: `note-${notes.length + 1}`, anchor: r.anchor, colour: colours[notes.length % colours.length] });
    }
  }
  viewer.setNotes(notes);
  viewer.setOpenNote(notes[0]?.id ?? null);
}

if (import.meta.hot) {
  import.meta.hot.accept('./houseSource', (mod) => {
    if (!mod) return;
    const m = mod as unknown as typeof source;
    assetUrl = m.modelAssetUrl;
    const next = pick(m);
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
