/**
 * Frames, panels and glass of doors and windows.
 *
 * An opening is drawn in its own frame: u across its width, v up its height, w
 * through the wall. The frame is the opening rectangle minus its panes, extruded to
 * the frame depth, so mullions and transoms are part of one clean solid.
 */
import type { WallOpening } from '../house/types';
import { difference, type PolyWithHoles } from '../geom/clip';
import { PlanarBuilder, type OwnerGeometry } from '../geom/planar';
import { extrude, face, rect, type LocalFrame } from './extrude';
import type { WallFrame } from './wallFrame';

export interface OpeningSpec {
  width: number;
  height: number;
  /** Panel widths across u; sums to width. */
  columns: number[];
  /** Height of a fixed top light, if any. */
  transom?: number;
  /** Door-like: no bottom frame member. */
  door: boolean;
  /** Leaves in the main row are glass; otherwise opaque. */
  glazed: boolean;
  /** Depth of the frame along w, centred on w = 0. */
  depth: number;
  profile: number;
  mullion: number;
}

export type OpeningParts = Map<'frame' | 'leaf' | 'glass', OwnerGeometry>;

export function buildOpeningParts(f: LocalFrame, spec: OpeningSpec): OpeningParts {
  const { width: W, height: H, profile: F, mullion: M, depth: D } = spec;
  const b = new PlanarBuilder();

  const bottom = spec.door ? 0 : F;
  const top = H - F;
  const rows: { v0: number; v1: number; light: boolean }[] = [];
  const T = spec.transom && spec.transom > F * 2 && spec.transom < H - F * 3 ? spec.transom : 0;
  if (T) {
    rows.push({ v0: bottom, v1: H - T - M / 2, light: false });
    rows.push({ v0: H - T + M / 2, v1: top, light: true });
  } else {
    rows.push({ v0: bottom, v1: top, light: false });
  }

  const edges = [0];
  for (const c of spec.columns) edges.push(edges[edges.length - 1] + c);
  const scale = W / edges[edges.length - 1];
  const cols: [number, number][] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const u0 = edges[i] * scale + (i === 0 ? F : M / 2);
    const u1 = edges[i + 1] * scale - (i === edges.length - 2 ? F : M / 2);
    if (u1 - u0 > 1) cols.push([u0, u1]);
  }

  const panes: { r: PolyWithHoles; leaf: boolean }[] = [];
  for (const row of rows) {
    if (row.v1 - row.v0 < 1) continue;
    // A top light over a door spans the full width; mullions only divide windows.
    const rowCols: [number, number][] = row.light && spec.door ? [[F, W - F]] : cols;
    for (const [u0, u1] of rowCols) {
      panes.push({ r: { outer: rect(u0, row.v0, u1, row.v1), holes: [] }, leaf: !spec.glazed && !row.light });
    }
  }

  const frame = difference([rect(0, 0, W, H)], panes.map((p) => p.r.outer));
  extrude(b, 'frame', f, frame, -D / 2, D / 2);

  for (const p of panes) {
    if (p.leaf) {
      extrude(b, 'leaf', f, [p.r], -2, 2);
    } else {
      face(b, 'glass', f, [p.r], 0);
    }
  }
  return b.build() as OpeningParts;
}

/** The local frame of a wall opening, and its spec from the house data. */
export function wallOpeningParts(wf: WallFrame, o: WallOpening): OpeningParts | null {
  if (o.type === 'opening') return null;
  const tc = (wf.tMin + wf.tMax) / 2;
  const z0 = wf.level.elevation + o.sill;
  const f: LocalFrame = {
    origin: wf.at3(o.offset, tc, z0),
    u: [wf.dir[0], wf.dir[1], 0],
    v: [0, 0, 1],
    // u × v: right-handed, pointing to the right of from→to.
    w: [wf.dir[1], -wf.dir[0], 0],
  };
  const door = o.type === 'door' || o.type === 'garage-door';
  const th = wf.tMax - wf.tMin;
  const columns = o.split ?? Array.from({ length: o.panels }, () => o.width / o.panels);
  return buildOpeningParts(f, {
    width: o.width,
    height: o.height,
    columns,
    transom: o.transom,
    door,
    glazed: o.glazed,
    depth: Math.max(3, Math.min(8, th - 4)),
    profile: door ? 7 : 6,
    mullion: o.type === 'sliding-door' ? 9 : 6,
  });
}

export function roofWindowParts(f: LocalFrame, width: number, length: number, panels: number, thickness: number): OpeningParts {
  return buildOpeningParts(f, {
    width,
    height: length,
    columns: Array.from({ length: panels }, () => width / panels),
    door: false,
    glazed: true,
    depth: Math.max(3, Math.min(8, thickness - 4)),
    profile: 7,
    mullion: 6,
  });
}

