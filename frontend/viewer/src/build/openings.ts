/**
 * Frames, panels and glass of doors and windows.
 *
 * An opening is drawn in its own frame: u across its width, v up its height, w
 * through the wall. The frame is the opening rectangle minus its panes, extruded to
 * the frame depth, so mullions and transoms are part of one clean solid.
 */
import type { Vec2, WallOpening } from '../house/types';
import { area, difference, intersection, offset, rings, type PolyWithHoles, type Ring } from '../geom/clip';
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
  /** A non-rectangular outline in (u, v), CCW; the frame and panes follow it. */
  outline?: Ring;
}

/**
 * The outline of a wall opening in its own (u, v) frame, CCW: a rectangle, a triangle
 * with its vertical side at the `tall` end and its apex `width` away at half height (a
 * right angle when width is half the height), a rectangle whose top slopes down from
 * `height` at the `tall` end to `low`, or a rectangle with rounded corners.
 */
export function openingOutline(o: Pick<WallOpening, 'width' | 'height' | 'shape' | 'tall' | 'low' | 'radius'>): Ring {
  const { width: W, height: H } = o;
  if (o.shape === 'triangle') {
    return o.tall === 'from'
      ? [[0, 0], [W, H / 2], [0, H]]
      : [[W, 0], [W, H], [0, H / 2]];
  }
  if (o.shape === 'sloped') {
    const L = o.low ?? H;
    return o.tall === 'from'
      ? [[0, 0], [W, 0], [W, L], [0, H]]
      : [[0, 0], [W, 0], [W, H], [0, L]];
  }
  if (o.shape === 'round') {
    const r = Math.min(o.radius ?? 0, W / 2, H / 2);
    if (r <= 0) return rect(0, 0, W, H);
    const out: Ring = [];
    const seg = 8;
    const corners: [number, number, number][] = [
      [W - r, r, -Math.PI / 2],
      [W - r, H - r, 0],
      [r, H - r, Math.PI / 2],
      [r, r, Math.PI],
    ];
    for (const [cu, cv, a0] of corners) {
      for (let i = 0; i <= seg; i++) {
        const a = a0 + (i / seg) * (Math.PI / 2);
        out.push([cu + r * Math.cos(a), cv + r * Math.sin(a)]);
      }
    }
    return out;
  }
  return rect(0, 0, W, H);
}

export type OpeningParts = Map<'frame' | 'leaf' | 'glass' | 'cladding', OwnerGeometry>;

export function buildOpeningParts(f: LocalFrame, spec: OpeningSpec): OpeningParts {
  if (spec.outline) return buildShapedParts(f, spec, spec.outline);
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

/**
 * A shaped opening: the frame is the outline minus its panes, where the panes are the
 * outline inset by the profile and split by vertical mullions clipped to it.
 */
function buildShapedParts(f: LocalFrame, spec: OpeningSpec, outline: Ring): OpeningParts {
  const { width: W, height: H, profile: F, mullion: M, depth: D } = spec;
  const b = new PlanarBuilder();
  const inner = rings(offset([outline], -F));

  const edges = [0];
  for (const c of spec.columns) edges.push(edges[edges.length - 1] + c);
  const scale = W / edges[edges.length - 1];
  const panes: PolyWithHoles[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    // The inset outline closes the outer ends; only the inner edges get a mullion.
    const u0 = i === 0 ? -1 : edges[i] * scale + M / 2;
    const u1 = i === edges.length - 2 ? W + 1 : edges[i + 1] * scale - M / 2;
    if (u1 - u0 <= 1) continue;
    for (const p of intersection(inner, [rect(u0, -1, u1, H + 1)])) {
      if (area([p]) > 4) panes.push(p);
    }
  }

  const frame = difference([outline], rings(panes));
  extrude(b, 'frame', f, frame, -D / 2, D / 2);
  for (const p of panes) {
    if (spec.glazed) face(b, 'glass', f, [p], 0);
    else extrude(b, 'leaf', f, [p], -2, 2);
  }
  return b.build() as OpeningParts;
}

/**
 * How an opening lies over a cladding of its wall: wholly inside it, when it goes through
 * the cladding's panels too; partly, which the generator cannot build; or not at all.
 */
export function claddingOverlap(o: WallOpening, c: WallOpening): 'inside' | 'partly' | 'none' {
  if (o.type === 'cladding' || c.type !== 'cladding' || o.wall !== c.wall) return 'none';
  const ds = Math.min(o.offset + o.width, c.offset + c.width) - Math.max(o.offset, c.offset);
  const dz = Math.min(o.sill + o.height, c.sill + c.height) - Math.max(o.sill, c.sill);
  if (ds < 0.5 || dz < 0.5) return 'none';
  return ds > o.width - 0.5 && dz > o.height - 0.5 ? 'inside' : 'partly';
}

/**
 * The local frame of a wall opening, and its spec from the house data. A cladding's panels
 * get a hole for each opening `inside` it.
 */
export function wallOpeningParts(wf: WallFrame, o: WallOpening, inside: WallOpening[]): OpeningParts | null {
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
  if (o.type === 'cladding') {
    // Its recess, filled up to `inset` short of the face it is on, up to the wall's top. w = tc - t.
    const inset = o.inset ?? 0;
    const [w0, w1] =
      o.face === 'left' ? [tc - wf.tMax + inset, tc - wf.tMax + o.depth!] : [tc - wf.tMin - o.depth!, tc - wf.tMin - inset];
    const s1 = o.offset + o.width;
    const topLow = Math.min(wf.topAt(o.offset), wf.topAt(s1), wf.topAt((o.offset + s1) / 2));
    const panels = rect(0, Math.max(0, wf.baseZ - z0), o.width, Math.min(o.height, topLow - z0));
    const holes = inside.map((h) => openingOutline(h).map(([u, v]): Vec2 => [u + h.offset - o.offset, v + h.sill - o.sill]));
    const b = new PlanarBuilder();
    extrude(b, 'cladding', f, difference([panels], holes), w0, w1);
    return b.build() as OpeningParts;
  }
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
    outline: o.shape === 'rectangle' ? undefined : openingOutline(o),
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

