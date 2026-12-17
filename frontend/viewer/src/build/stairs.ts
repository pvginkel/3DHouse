/**
 * Stairs: steps along a walking line. A straight path gives a straight flight;
 * at a bend the risers fan around the inside corner (winders) over one stair width
 * either side of the bend, and the riser at the bend runs along the mitre.
 *
 * A closed stair is drawn as one solid down to the floor at its foot (the space under
 * it boxed in), so it does not float: every tread is a column from the floor to its
 * top, and only the parts of the column sides that stand clear of the neighbouring
 * treads become faces. An open stair (open risers) draws each tread as a board with
 * nothing under it.
 */
import type { Stair, Vec2, Vec3 } from '../house/types';
import { ccw, difference, pointInRings, type Ring } from '../geom/clip';
import { PlanarBuilder, type OwnerGeometry } from '../geom/planar';

export interface BuiltStair {
  geometry: OwnerGeometry;
  treads: Ring[];
  /** Top of each tread (absolute z), parallel to `treads`. */
  tops: number[];
}

interface Seg {
  a: Vec2;
  dir: Vec2;
  nrm: Vec2;
  len: number;
  s0: number;
  /** Mitre offsets (along this segment) at its start and end, per side (+1 left, -1 right). */
  dStart: Record<number, number>;
  dEnd: Record<number, number>;
}

export function buildStair(st: Stair): BuiltStair {
  const segs = segments(st);
  const total = segs.reduce((s, g) => s + g.len, 0);
  const n = st.steps;
  const rise = (st.top - st.bottom) / n;
  const going = total / Math.max(1, n - 1);
  const half = st.width / 2;

  const sidePoint = (s: number, side: 1 | -1): Vec2 => {
    let j = segs.findIndex((g) => s <= g.s0 + g.len + 1e-6);
    if (j < 0) j = segs.length - 1;
    const g = segs[j];
    const u = Math.max(0, Math.min(g.len, s - g.s0));
    const T = Math.min(st.width, g.len / 2);
    const ds = g.dStart[side];
    const de = g.dEnd[side];
    let a = u;
    if (T > 1e-6 && u < T) a = ds + ((T - ds) * u) / T;
    else if (T > 1e-6 && u > g.len - T) a = g.len - T + ((g.len + de - (g.len - T)) * (u - (g.len - T))) / T;
    return [g.a[0] + g.dir[0] * a + g.nrm[0] * side * half, g.a[1] + g.dir[1] * a + g.nrm[1] * side * half];
  };
  const mitre = (k: number, side: 1 | -1): Vec2 => {
    // Mitre point at the start of segment k.
    const g = segs[k];
    return [g.a[0] + g.dir[0] * g.dStart[side] + g.nrm[0] * side * half, g.a[1] + g.dir[1] * g.dStart[side] + g.nrm[1] * side * half];
  };

  const treads: Ring[] = [];
  const tops: number[] = [];
  for (let k = 1; k <= n - 1; k++) {
    const sa = (k - 1) * going;
    const sb = k * going;
    const right: Vec2[] = [sidePoint(sa, -1)];
    const left: Vec2[] = [sidePoint(sa, 1)];
    for (let j = 1; j < segs.length; j++) {
      if (segs[j].s0 > sa + 1e-6 && segs[j].s0 < sb - 1e-6) {
        right.push(mitre(j, -1));
        left.push(mitre(j, 1));
      }
    }
    right.push(sidePoint(sb, -1));
    left.push(sidePoint(sb, 1));
    treads.push(ccw([...right, ...left.reverse()]));
    tops.push(st.bottom + k * rise);
  }
  const geometry = st.open ? boards(st.id, treads, tops, Math.min(BOARD, rise / 2)) : solid(st.id, treads, tops, st.bottom);
  return { geometry, treads, tops };
}

/** An open stair's tread thickness: how it looks, not a dimension of a house. */
const BOARD = 5;

/** Each tread a board `thick` under its top, all its sides faces. */
function boards(id: string, treads: Ring[], tops: number[], thick: number): OwnerGeometry {
  const b = new PlanarBuilder();
  treads.forEach((r, k) => {
    const z = tops[k];
    const lo = z - thick;
    b.add(id, r.map(([x, y]) => [x, y, z] as Vec3));
    b.add(id, [...r].reverse().map(([x, y]) => [x, y, lo] as Vec3));
    for (let i = 0; i < r.length; i++) {
      const p = r[i];
      const q = r[(i + 1) % r.length];
      b.add(id, [[p[0], p[1], lo], [q[0], q[1], lo], [q[0], q[1], z], [p[0], p[1], z]]);
    }
  });
  return b.build().get(id) ?? { positions: [], normals: [], edges: [] };
}

/** Columns from `bottom` to each tread's top, faces only where they stand clear. */
function solid(id: string, treads: Ring[], tops: number[], bottom: number): OwnerGeometry {
  const b = new PlanarBuilder();
  const allPts = treads.flat();
  treads.forEach((r, k) => {
    const z = tops[k];
    b.add(id, r.map(([x, y]) => [x, y, z] as Vec3));
    b.add(id, [...r].reverse().map(([x, y]) => [x, y, bottom] as Vec3));
    for (let i = 0; i < r.length; i++) {
      const a = r[i];
      const c = r[(i + 1) % r.length];
      for (const [p, q] of split(a, c, allPts)) {
        const ex = q[0] - p[0];
        const ey = q[1] - p[1];
        const el = Math.hypot(ex, ey);
        if (el < 0.05) continue;
        const probe: Vec2 = [(p[0] + q[0]) / 2 + (ey / el) * 0.05, (p[1] + q[1]) / 2 - (ex / el) * 0.05];
        const nb = treads.findIndex((t, j) => j !== k && pointInRings(probe, [t]));
        const lo = nb >= 0 ? tops[nb] : bottom;
        if (lo >= z - 0.01) continue;
        const pieces = nb >= 0 ? difference([[[0, bottom], [el, bottom], [el, z], [0, z]]], [[[0, bottom], [el, bottom], [el, lo], [0, lo]]]) : [{ outer: [[0, bottom], [el, bottom], [el, z], [0, z]] as Ring, holes: [] }];
        for (const pc of pieces) {
          b.add(id, pc.outer.map(([s, h]) => [p[0] + (ex * s) / el, p[1] + (ey * s) / el, h] as Vec3));
        }
      }
    }
  });
  return b.build().get(id) ?? { positions: [], normals: [], edges: [] };
}

function split(a: Vec2, b: Vec2, pts: Vec2[]): [Vec2, Vec2][] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-6) return [];
  const len = Math.sqrt(l2);
  const ts = [0, 1];
  for (const p of pts) {
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
    if (t <= 1e-6 || t >= 1 - 1e-6) continue;
    if (Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len < 0.02) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const out: [Vec2, Vec2][] = [];
  for (let i = 0; i + 1 < ts.length; i++) {
    if ((ts[i + 1] - ts[i]) * len < 0.01) continue;
    out.push([
      [a[0] + dx * ts[i], a[1] + dy * ts[i]],
      [a[0] + dx * ts[i + 1], a[1] + dy * ts[i + 1]],
    ]);
  }
  return out;
}

function segments(st: Stair): Seg[] {
  const pts = st.path;
  const segs: Seg[] = [];
  let s0 = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    const dir: Vec2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    segs.push({ a, dir, nrm: [-dir[1], dir[0]], len, s0, dStart: { 1: 0, [-1]: 0 }, dEnd: { 1: 0, [-1]: 0 } });
    s0 += len;
  }
  const half = st.width / 2;
  for (let j = 0; j + 1 < segs.length; j++) {
    const g = segs[j];
    const h = segs[j + 1];
    const v = h.a;
    for (const side of [1, -1] as const) {
      const p: Vec2 = [v[0] + g.nrm[0] * side * half, v[1] + g.nrm[1] * side * half];
      const q: Vec2 = [v[0] + h.nrm[0] * side * half, v[1] + h.nrm[1] * side * half];
      const den = g.dir[0] * h.dir[1] - g.dir[1] * h.dir[0];
      if (Math.abs(den) < 1e-6) continue;
      const t = ((q[0] - p[0]) * h.dir[1] - (q[1] - p[1]) * h.dir[0]) / den;
      const m: Vec2 = [p[0] + g.dir[0] * t, p[1] + g.dir[1] * t];
      g.dEnd[side] = (m[0] - v[0]) * g.dir[0] + (m[1] - v[1]) * g.dir[1];
      h.dStart[side] = (m[0] - v[0]) * h.dir[0] + (m[1] - v[1]) * h.dir[1];
    }
  }
  return segs;
}
