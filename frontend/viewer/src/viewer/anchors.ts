/**
 * A note's anchor: one face of one element of the house, named by the element's id,
 * plus x/y on that face in the face's own frame, in centimetres:
 *
 *   wall           left | right of from→to   x along from→to from `from`, y up from the wall's foot
 *   wall opening   left | right, as its wall  x along the wall from the opening's near side,
 *                                            y up from its bottom
 *   slab           top | underside           plan x and y
 *   roof           top | underside           x along the eave, y up the slope, from the
 *                                            outline's first point
 *   roof opening   top | underside, as its roof  the same, from the opening's low corner
 *
 * So a note moves with its element. Nothing else takes a note: a stair, a room's
 * generated floor, a wall's ends and top, a slab's or a roof's edge. An anchor is lost
 * when the house has no such element or face, or when the spot is no longer on the
 * face as drawn: past a shortened end, outside an outline, inside an opening or a hole.
 */
import type { Vec3 } from '../house/types';
import type { BuiltElement, BuiltHouse } from '../build/house';

export type AnchorSide = 'left' | 'right' | 'top' | 'underside';

export interface Anchor {
  element: string;
  side: AnchorSide;
  x: number;
  y: number;
}

/** Why a spot takes no note. */
export type NoAnchorReason = 'nothing' | 'stair' | 'floor' | 'edge';

/** Where an anchor is: the point on its face and the face's outward unit normal. */
export interface AnchorSpot {
  point: Vec3;
  normal: Vec3;
}

/** A face's frame: x = 0, y = 0 on it, its in-plane axes and its outward normal. */
interface FaceFrame {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
  /** Openings: how deep behind the host's face the opening may lie. */
  depth: number;
}

const ON_PLANE = 0.5;
const SIDES: AnchorSide[] = ['left', 'right', 'top', 'underside'];
/** How far inside its face a point on the face's border is pinned, cm. */
const INSIDE = 0.01;

export class Anchors {
  private readonly byId: Map<string, BuiltElement>;

  constructor(built: BuiltHouse) {
    this.byId = new Map(built.elements.map((e) => [e.id, e]));
  }

  /** Where an anchor is on this house, or null when it is lost. */
  resolve(a: Anchor): AnchorSpot | null {
    const e = this.byId.get(a.element);
    const f = e && this.frame(e, a.side);
    if (!e || !f) return null;
    const p = add(f.origin, add(scale(f.u, a.x), scale(f.v, a.y)));
    if (e.kind === 'opening') {
      // An opening's face is what the house shows through its host's face there:
      // frame, leaf or glass, somewhere inside the host's thickness.
      const t = rayHit(e, add(p, f.n), scale(f.n, -1), f.depth + 2);
      return t === null ? null : { point: add(p, scale(f.n, 1 - t)), normal: f.n };
    }
    return onFace(e, p, f.n) ? { point: p, normal: f.n } : null;
  }

  /**
   * The anchor of a spot hit on an element: `point` on it, `normal` the face hit and
   * `dir` the ray's direction; or why the spot takes no note.
   */
  fromHit(id: string, point: Vec3, normal: Vec3, dir: Vec3): Anchor | NoAnchorReason {
    const e = this.byId.get(id);
    if (!e) return 'nothing';
    let side: AnchorSide | null = null;
    switch (e.kind) {
      case 'stair':
        return 'stair';
      case 'room-floor':
        return 'floor';
      case 'wall': {
        const w = e.wall!;
        const d = normal[0] * w.nrm[0] + normal[1] * w.nrm[1];
        side = d > 0.9 ? 'left' : d < -0.9 ? 'right' : null;
        break;
      }
      case 'opening': {
        // The side the ray comes from: a hit on a frame's reveal or the back of the
        // glass is still the face seen.
        const o = e.opening!;
        if (o.roof) side = dot(dir, o.roof.n) < 0 ? 'top' : 'underside';
        else {
          const w = this.byId.get(e.host!)!.wall!;
          side = dir[0] * w.nrm[0] + dir[1] * w.nrm[1] < 0 ? 'left' : 'right';
        }
        break;
      }
      case 'slab':
        side = normal[2] > 0.9 ? 'top' : normal[2] < -0.9 ? 'underside' : null;
        break;
      case 'roof': {
        const d = dot(normal, e.roof!.n);
        side = d > 0.9 ? 'top' : d < -0.9 ? 'underside' : null;
        break;
      }
    }
    if (!side) return 'edge';
    const f = this.frame(e, side)!;
    const r = sub(point, f.origin);
    return { element: id, side, x: dot(r, f.u), y: dot(r, f.v) };
  }

  /**
   * The anchor of a point on the house that is no hit on a face: a ruler end that
   * snapped to a corner or an edge. It is pinned to a face it lies on, of `prefer`
   * before any other element's, one that faces against `dir` before one that does
   * not; else why it takes none, by what it snapped to.
   */
  fromPoint(p: Vec3, dir: Vec3, prefer: string | null): Anchor | NoAnchorReason {
    const first = prefer === null ? undefined : this.byId.get(prefer);
    let back: Anchor | null = null;
    for (const e of first ? [first, ...this.byId.values()] : this.byId.values()) {
      for (const side of SIDES) {
        const f = this.frame(e, side);
        if (!f) continue;
        const a = e.kind === 'opening' ? this.onOpening(e, side, f, p) : onFaceNear(e, f, side, p);
        if (!a) continue;
        if (dot(f.n, dir) < 0) return a;
        back ??= a;
      }
    }
    if (back) return back;
    return first?.kind === 'stair' ? 'stair' : first?.kind === 'room-floor' ? 'floor' : first ? 'edge' : 'nothing';
  }

  /** An opening's anchor for a point on what the house shows of it from that side. */
  private onOpening(e: BuiltElement, side: AnchorSide, f: FaceFrame, p: Vec3): Anchor | null {
    const r = sub(p, f.origin);
    const a = { element: e.id, side, x: dot(r, f.u), y: dot(r, f.v) };
    const s = this.resolve(a);
    return s && dist(s.point, p) <= ON_PLANE ? a : null;
  }

  private frame(e: BuiltElement, side: AnchorSide): FaceFrame | null {
    const vertical = side === 'left' || side === 'right';
    if (e.kind === 'wall' && vertical) {
      const w = e.wall!;
      const [t, k] = side === 'left' ? [w.tMax, 1] : [w.tMin, -1];
      return {
        origin: [w.from[0] + w.nrm[0] * t, w.from[1] + w.nrm[1] * t, w.baseZ],
        u: [w.dir[0], w.dir[1], 0],
        v: [0, 0, 1],
        n: [w.nrm[0] * k, w.nrm[1] * k, 0],
        depth: 0,
      };
    }
    if (e.kind === 'slab' && !vertical) {
      const top = side === 'top';
      return { origin: [0, 0, top ? e.slab!.top : e.slab!.bottom], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, top ? 1 : -1], depth: 0 };
    }
    if (e.kind === 'roof' && !vertical) {
      const r = e.roof!;
      return side === 'top'
        ? { origin: r.origin, u: r.h, v: r.s, n: r.n, depth: 0 }
        : { origin: sub(r.origin, scale(r.n, r.thickness)), u: r.h, v: r.s, n: scale(r.n, -1), depth: 0 };
    }
    if (e.kind !== 'opening') return null;
    const o = e.opening!;
    if (o.wall && vertical) {
      const host = this.frame(this.byId.get(e.host!)!, side)!;
      const w = this.byId.get(e.host!)!.wall!;
      return { ...host, origin: [host.origin[0] + w.dir[0] * o.wall.s0, host.origin[1] + w.dir[1] * o.wall.s0, o.wall.z0], depth: w.tMax - w.tMin };
    }
    if (o.roof && !vertical) {
      const r = o.roof;
      const corner = sub(r.centre, add(scale(r.h, r.width / 2), scale(r.s, r.length / 2)));
      const t = this.byId.get(e.host!)!.roof!.thickness;
      return side === 'top'
        ? { origin: corner, u: r.h, v: r.s, n: r.n, depth: t }
        : { origin: sub(corner, scale(r.n, t)), u: r.h, v: r.s, n: scale(r.n, -1), depth: t };
    }
    return null;
  }
}

/** Whether `p` lies on a drawn triangle of the element that faces along `n`. */
function onFace(e: BuiltElement, p: Vec3, n: Vec3): boolean {
  for (const part of e.parts) {
    if (part.role === 'glass') continue;
    const q = part.geometry.positions;
    for (let i = 0; i < q.length; i += 9) {
      const a: Vec3 = [q[i], q[i + 1], q[i + 2]];
      const e1 = sub([q[i + 3], q[i + 4], q[i + 5]], a);
      const e2 = sub([q[i + 6], q[i + 7], q[i + 8]], a);
      const c = cross(e1, e2);
      const len = Math.hypot(c[0], c[1], c[2]);
      if (len < 1e-9 || dot(c, n) < 0.999 * len) continue;
      const r = sub(p, a);
      if (Math.abs(dot(r, c)) / len > ON_PLANE) continue;
      // Barycentric coordinates of p in the triangle's plane.
      const d11 = dot(e1, e1);
      const d12 = dot(e1, e2);
      const d22 = dot(e2, e2);
      const r1 = dot(r, e1);
      const r2 = dot(r, e2);
      const den = d11 * d22 - d12 * d12;
      const s = (d22 * r1 - d12 * r2) / den;
      const t = (d11 * r2 - d12 * r1) / den;
      if (s >= -1e-6 && t >= -1e-6 && s + t <= 1 + 1e-6) return true;
    }
  }
  return false;
}

/**
 * The anchor of a point on the border or inside of the element's drawn face along
 * the frame's normal, within ON_PLANE of it: pinned a hair inside the face, so it
 * resolves on it whatever the rounding of the point.
 */
function onFaceNear(e: BuiltElement, f: FaceFrame, side: AnchorSide, p: Vec3): Anchor | null {
  let best: { q: Vec3; d: number } | null = null;
  for (const part of e.parts) {
    if (part.role === 'glass') continue;
    const q = part.geometry.positions;
    for (let i = 0; i < q.length; i += 9) {
      const a: Vec3 = [q[i], q[i + 1], q[i + 2]];
      const b: Vec3 = [q[i + 3], q[i + 4], q[i + 5]];
      const c: Vec3 = [q[i + 6], q[i + 7], q[i + 8]];
      const n = cross(sub(b, a), sub(c, a));
      const len = Math.hypot(n[0], n[1], n[2]);
      if (len < 1e-9 || dot(n, f.n) < 0.999 * len) continue;
      const near = closestOnTriangle(p, a, b, c);
      const d = dist(near, p);
      if (d > ON_PLANE || (best && d >= best.d)) continue;
      const centre = scale(add(add(a, b), c), 1 / 3);
      const k = dist(centre, near);
      best = { q: k <= INSIDE ? centre : add(near, scale(sub(centre, near), INSIDE / k)), d };
    }
  }
  if (!best) return null;
  const r = sub(best.q, f.origin);
  return { element: e.id, side, x: dot(r, f.u), y: dot(r, f.v) };
}

/** The point of triangle abc nearest p (Ericson, Real-Time Collision Detection 5.1.5). */
function closestOnTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, scale(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const den = 1 / (va + vb + vc);
  return add(a, add(scale(ab, vb * den), scale(ac, vc * den)));
}

/** Distance along a unit ray to the nearest triangle of the element, within `max`. */
function rayHit(e: BuiltElement, o: Vec3, d: Vec3, max: number): number | null {
  let best: number | null = null;
  for (const part of e.parts) {
    const q = part.geometry.positions;
    for (let i = 0; i < q.length; i += 9) {
      const a: Vec3 = [q[i], q[i + 1], q[i + 2]];
      const e1 = sub([q[i + 3], q[i + 4], q[i + 5]], a);
      const e2 = sub([q[i + 6], q[i + 7], q[i + 8]], a);
      const pv = cross(d, e2);
      const det = dot(e1, pv);
      if (Math.abs(det) < 1e-9) continue;
      const tv = sub(o, a);
      const u = dot(tv, pv) / det;
      if (u < -1e-6 || u > 1 + 1e-6) continue;
      const qv = cross(tv, e1);
      const v = dot(d, qv) / det;
      if (v < -1e-6 || u + v > 1 + 1e-6) continue;
      const t = dot(e2, qv) / det;
      if (t > 0 && t <= max && (best === null || t < best)) best = t;
    }
  }
  return best;
}

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale(a: Vec3, k: number): Vec3 {
  return [a[0] * k, a[1] * k, a[2] * k];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function dist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
