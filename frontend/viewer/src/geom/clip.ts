/**
 * 2D polygon booleans and offsets, on top of Clipper (integer coordinates, so
 * unions of touching wall footprints are exact).
 *
 * A "region" here is a flat list of rings: outer rings counter-clockwise, holes
 * clockwise, read with the non-zero rule. Results come back as `PolyWithHoles`
 * when the outer/hole nesting matters (triangulation) or as rings otherwise.
 */
import * as ClipperNS from 'clipper-lib';
import type { Vec2 } from '../house/types';

type ClipperLibT = typeof ClipperNS;
const ClipperLib: ClipperLibT = ((ClipperNS as unknown as { default?: ClipperLibT }).default ?? ClipperNS) as ClipperLibT;

/** Clipper works in integers: 1 unit = 1/SCALE cm. */
const SCALE = 100;

export type Ring = Vec2[];
export interface PolyWithHoles {
  outer: Ring;
  holes: Ring[];
}

function toPath(r: Ring): ClipperNS.Path {
  return r.map(([x, y]) => ({ X: Math.round(x * SCALE), Y: Math.round(y * SCALE) }));
}

function fromPath(p: ClipperNS.Path): Ring {
  return p.map((q) => [q.X / SCALE, q.Y / SCALE] as Vec2);
}

function treeToPolys(tree: ClipperNS.PolyTree): PolyWithHoles[] {
  const out: PolyWithHoles[] = [];
  const visitOuter = (node: ClipperNS.PolyNode) => {
    const poly: PolyWithHoles = { outer: fromPath(node.Contour()), holes: [] };
    out.push(poly);
    for (const hole of node.Childs()) {
      poly.holes.push(fromPath(hole.Contour()));
      for (const inner of hole.Childs()) visitOuter(inner);
    }
  };
  for (const n of tree.Childs()) visitOuter(n);
  return out.filter((p) => p.outer.length >= 3);
}

function execute(
  type: ClipperNS.ClipType,
  subject: Ring[],
  clip: Ring[] = [],
): PolyWithHoles[] {
  const c = new ClipperLib.Clipper();
  c.StrictlySimple = true;
  const subj = subject.filter((r) => r.length >= 3).map(toPath);
  if (subj.length === 0) return [];
  c.AddPaths(subj, ClipperLib.PolyType.ptSubject, true);
  const cl = clip.filter((r) => r.length >= 3).map(toPath);
  if (cl.length) c.AddPaths(cl, ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  c.Execute(type, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return treeToPolys(tree);
}

export function union(rings: Ring[]): PolyWithHoles[] {
  return execute(ClipperLib.ClipType.ctUnion, rings);
}

export function difference(subject: Ring[], clip: Ring[]): PolyWithHoles[] {
  if (clip.length === 0) return union(subject);
  return execute(ClipperLib.ClipType.ctDifference, subject, clip);
}

export function intersection(subject: Ring[], clip: Ring[]): PolyWithHoles[] {
  return execute(ClipperLib.ClipType.ctIntersection, subject, clip);
}

/** Grows (delta > 0) or shrinks a region, with mitred corners. */
export function offset(rings: Ring[], delta: number): PolyWithHoles[] {
  const co = new ClipperLib.ClipperOffset(4, 0.25 * SCALE);
  co.AddPaths(rings.filter((r) => r.length >= 3).map(toPath), ClipperLib.JoinType.jtMiter, ClipperLib.EndType.etClosedPolygon);
  const tree = new ClipperLib.PolyTree();
  co.Execute(tree, delta * SCALE);
  return treeToPolys(tree);
}

/** The flat ring list of a set of polygons (outer CCW, holes CW). */
export function rings(polys: PolyWithHoles[]): Ring[] {
  const out: Ring[] = [];
  for (const p of polys) {
    out.push(p.outer, ...p.holes);
  }
  return out;
}

export function signedArea(r: Ring): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  }
  return a / 2;
}

export function area(polys: PolyWithHoles[]): number {
  let a = 0;
  for (const p of polys) {
    a += Math.abs(signedArea(p.outer));
    for (const h of p.holes) a -= Math.abs(signedArea(h));
  }
  return a;
}

/** Counter-clockwise copy of a ring. */
export function ccw(r: Ring): Ring {
  return signedArea(r) < 0 ? [...r].reverse() : r;
}

/** Clockwise copy of a ring. */
export function cw(r: Ring): Ring {
  return signedArea(r) > 0 ? [...r].reverse() : r;
}

/** Non-zero winding test against a flat ring list. */
export function pointInRings(p: Vec2, rs: Ring[]): boolean {
  let w = 0;
  const [x, y] = p;
  for (const r of rs) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [x1, y1] = r[j];
      const [x2, y2] = r[i];
      if (y1 <= y) {
        if (y2 > y && (x2 - x1) * (y - y1) - (x - x1) * (y2 - y1) > 0) w++;
      } else if (y2 <= y && (x2 - x1) * (y - y1) - (x - x1) * (y2 - y1) < 0) {
        w--;
      }
    }
  }
  return w !== 0;
}

export function pointInPolys(p: Vec2, polys: PolyWithHoles[]): boolean {
  return pointInRings(p, rings(polys));
}

/** Distance from a point to the nearest ring edge. */
export function distanceToRings(p: Vec2, rs: Ring[]): number {
  let best = Infinity;
  for (const r of rs) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      best = Math.min(best, distToSegment(p, r[j], r[i]));
    }
  }
  return best;
}

export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function bounds(rs: Ring[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rs) {
    for (const [x, y] of r) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  return { minX, minY, maxX, maxY };
}

/**
 * The most interior point of a region (largest distance to its boundary), by a
 * coarse grid search refined once. Used to stand inside L-shaped rooms.
 */
export function interiorPoint(rs: Ring[], step = 10): Vec2 | null {
  const b = bounds(rs);
  if (!Number.isFinite(b.minX)) return null;
  const found: { p: Vec2 | null; d: number } = { p: null, d: -1 };
  const scan = (x0: number, x1: number, y0: number, y1: number, s: number) => {
    for (let x = x0; x <= x1; x += s) {
      for (let y = y0; y <= y1; y += s) {
        const p: Vec2 = [x, y];
        if (!pointInRings(p, rs)) continue;
        const d = distanceToRings(p, rs);
        if (d > found.d) {
          found.d = d;
          found.p = p;
        }
      }
    }
  };
  scan(b.minX + step / 2, b.maxX, b.minY + step / 2, b.maxY, step);
  if (found.p) {
    const [bx, by] = found.p;
    scan(bx - step, bx + step, by - step, by + step, step / 5);
  }
  return found.p;
}
