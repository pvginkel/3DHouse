import type { Vec3 } from '../house/types';
import { ccw, cw, type PolyWithHoles, type Ring } from '../geom/clip';
import type { AddOptions, PlanarBuilder } from '../geom/planar';

/**
 * A local right-handed frame: 2D shapes are drawn in (u, v) and extruded along w.
 */
export interface LocalFrame {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  w: Vec3;
}

export function local(f: LocalFrame, u: number, v: number, w: number): Vec3 {
  return [
    f.origin[0] + f.u[0] * u + f.v[0] * v + f.w[0] * w,
    f.origin[1] + f.u[1] * u + f.v[1] * v + f.w[1] * w,
    f.origin[2] + f.u[2] * u + f.v[2] * v + f.w[2] * w,
  ];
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

/** Extrudes a (u, v) region along w, from w0 to w1, as closed planar faces. */
export function extrude(
  builder: PlanarBuilder,
  owner: string,
  f: LocalFrame,
  polys: PolyWithHoles[],
  w0: number,
  w1: number,
  opts: AddOptions = {},
): void {
  const neg: Vec3 = [-f.w[0], -f.w[1], -f.w[2]];
  for (const p of polys) {
    const outer = ccw(p.outer);
    const holes = p.holes.map(cw);
    const at = (r: Ring, w: number) => r.map(([u, v]) => local(f, u, v, w));
    builder.add(owner, orient(at(outer, w1), f.w), holes.map((h) => orient(at(h, w1), neg)), opts);
    builder.add(owner, orient(at(outer, w0), neg), holes.map((h) => orient(at(h, w0), f.w)), opts);
    for (const r of [outer, ...holes]) {
      for (let i = 0; i < r.length; i++) {
        const a = r[i];
        const b = r[(i + 1) % r.length];
        const du = b[0] - a[0];
        const dv = b[1] - a[1];
        // Outward: right of a→b (the solid lies left of every ring edge).
        const n: Vec3 = [f.u[0] * dv - f.v[0] * du, f.u[1] * dv - f.v[1] * du, f.u[2] * dv - f.v[2] * du];
        builder.add(owner, orient([local(f, a[0], a[1], w0), local(f, b[0], b[1], w0), local(f, b[0], b[1], w1), local(f, a[0], a[1], w1)], n), [], opts);
      }
    }
  }
}

/** A single flat face of a (u, v) region at w, facing +w. */
export function face(builder: PlanarBuilder, owner: string, f: LocalFrame, polys: PolyWithHoles[], w: number): void {
  for (const p of polys) {
    const at = (r: Ring) => r.map(([u, v]) => local(f, u, v, w));
    builder.add(owner, orient(at(ccw(p.outer)), f.w), p.holes.map((h) => orient(at(cw(h)), [-f.w[0], -f.w[1], -f.w[2]])));
  }
}

export function rect(u0: number, v0: number, u1: number, v1: number): Ring {
  return [
    [u0, v0],
    [u1, v0],
    [u1, v1],
    [u0, v1],
  ];
}
