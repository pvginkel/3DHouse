/**
 * Pitched roof faces: the outline is the top surface; the slab goes `thickness`
 * down along the face normal. Roof windows cut through it.
 */
import type { Roof, RoofOpening, Vec3 } from '../house/types';
import { boxCutter, PlanarBuilder, type OwnerGeometry } from '../geom/planar';
import { type LocalFrame } from './extrude';
import { roofWindowParts, type OpeningParts } from './openings';

export interface RoofFrame {
  roof: Roof;
  /** Upward unit normal of the face. */
  n: Vec3;
  /** In-plane unit vectors: horizontal (along the eave) and up the slope. */
  h: Vec3;
  s: Vec3;
  /** Plane: n·p = d (top surface). */
  d: number;
  /** z of the top surface above plan point (x, y). */
  zAt(x: number, y: number): number;
}

export function roofFrame(roof: Roof): RoofFrame {
  const r = roof.outline;
  let nx = 0;
  let ny = 0;
  let nz = 0;
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
    cx += a[0];
    cy += a[1];
    cz += a[2];
  }
  let l = Math.hypot(nx, ny, nz) || 1;
  if (nz < 0) l = -l;
  const n: Vec3 = [nx / l, ny / l, nz / l];
  const d = (n[0] * cx + n[1] * cy + n[2] * cz) / r.length;
  let h: Vec3;
  if (Math.abs(n[2]) > 0.9999) h = [1, 0, 0];
  else {
    const hl = Math.hypot(n[1], n[0]);
    h = [-n[1] / hl, n[0] / hl, 0];
  }
  // s = n × h, which points up the slope.
  let s: Vec3 = [n[1] * h[2] - n[2] * h[1], n[2] * h[0] - n[0] * h[2], n[0] * h[1] - n[1] * h[0]];
  if (s[2] < 0) {
    s = [-s[0], -s[1], -s[2]];
    h = [-h[0], -h[1], -h[2]];
  }
  return {
    roof,
    n,
    h,
    s,
    d,
    zAt: (x, y) => (Math.abs(n[2]) < 1e-6 ? cz / r.length : (d - n[0] * x - n[1] * y) / n[2]),
  };
}

export interface BuiltRoof {
  frame: RoofFrame;
  geometry: OwnerGeometry;
  windows: { opening: RoofOpening; parts: OpeningParts }[];
}

export function buildRoof(roof: Roof, windows: RoofOpening[]): BuiltRoof {
  const f = roofFrame(roof);
  const t = roof.thickness;
  const top = roof.outline;
  const bottom = top.map((p) => [p[0] - f.n[0] * t, p[1] - f.n[1] * t, p[2] - f.n[2] * t] as Vec3);
  const b = new PlanarBuilder();
  const id = roof.id;
  b.add(id, orient(top, f.n));
  b.add(id, orient(bottom, neg(f.n)));
  const c = centroid(top);
  for (let i = 0; i < top.length; i++) {
    const j = (i + 1) % top.length;
    const quad = [top[i], bottom[i], bottom[j], top[j]];
    // Outward: away from the face centre, within the plane.
    const mid = [(top[i][0] + top[j][0]) / 2 - c[0], (top[i][1] + top[j][1]) / 2 - c[1], (top[i][2] + top[j][2]) / 2 - c[2]];
    b.add(id, orient(quad, [mid[0], mid[1], mid[2]]));
  }

  const built: BuiltRoof['windows'] = [];
  for (const w of windows) {
    const z = f.zAt(w.at[0], w.at[1]);
    const ctr: Vec3 = [w.at[0], w.at[1], z];
    const hw = w.width / 2;
    const hl = w.length / 2;
    const mid: Vec3 = [ctr[0] - f.n[0] * (t / 2), ctr[1] - f.n[1] * (t / 2), ctr[2] - f.n[2] * (t / 2)];
    b.addCutter(boxCutter(mid, [f.h, f.s, f.n], [hw, hl, t / 2 + 1]));
    const P = (u: number, v: number, w2: number): Vec3 => [
      ctr[0] + f.h[0] * u + f.s[0] * v - f.n[0] * w2,
      ctr[1] + f.h[1] * u + f.s[1] * v - f.n[1] * w2,
      ctr[2] + f.h[2] * u + f.s[2] * v - f.n[2] * w2,
    ];
    const reveal = (pts: Vec3[], nrm: Vec3) => b.add(id, orient(pts, nrm), [], { noCut: true });
    reveal([P(-hw, -hl, 0), P(-hw, hl, 0), P(-hw, hl, t), P(-hw, -hl, t)], f.h);
    reveal([P(hw, -hl, 0), P(hw, hl, 0), P(hw, hl, t), P(hw, -hl, t)], neg(f.h));
    reveal([P(-hw, -hl, 0), P(hw, -hl, 0), P(hw, -hl, t), P(-hw, -hl, t)], f.s);
    reveal([P(-hw, hl, 0), P(hw, hl, 0), P(hw, hl, t), P(-hw, hl, t)], neg(f.s));
    const lf: LocalFrame = { origin: P(-hw, -hl, t / 2), u: f.h, v: f.s, w: f.n };
    built.push({ opening: w, parts: roofWindowParts(lf, w.width, w.length, w.panels, t) });
  }

  return { frame: f, geometry: b.build().get(id) ?? { positions: [], normals: [], edges: [] }, windows: built };
}

function neg(v: Vec3): Vec3 {
  return [-v[0], -v[1], -v[2]];
}

function centroid(r: Vec3[]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const p of r) {
    c[0] += p[0] / r.length;
    c[1] += p[1] / r.length;
    c[2] += p[2] / r.length;
  }
  return c;
}

function orient(r: Vec3[], n: Vec3): Vec3[] {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return nx * n[0] + ny * n[1] + nz * n[2] < 0 ? [...r].reverse() : r;
}
