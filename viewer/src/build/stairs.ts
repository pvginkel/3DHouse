/**
 * Stairs: steps along a walking line. A straight path gives a straight flight;
 * at a bend the risers fan around the inside corner (winders) over one stair width
 * either side of the bend, and the riser at the bend runs along the mitre.
 */
import type { Stair, Vec2 } from '../house/types';
import { union, type Ring } from '../geom/clip';
import { PlanarBuilder, type OwnerGeometry } from '../geom/planar';

export interface BuiltStair {
  geometry: OwnerGeometry;
  treads: Ring[];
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

  const b = new PlanarBuilder();
  const treads: Ring[] = [];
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
    const ring: Ring = [...right, ...left.reverse()];
    treads.push(ring);
    const z1 = st.bottom + k * rise;
    b.addPrism(st.id, union([ring]), z1 - rise, z1);
  }
  return { geometry: b.build().get(st.id) ?? { positions: [], normals: [], edges: [] }, treads };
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
