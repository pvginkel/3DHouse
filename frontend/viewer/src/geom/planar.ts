/**
 * Builds clean meshes out of planar polygons.
 *
 * Every generator (walls, slabs, roofs, stairs, frames) describes its solids as
 * planar faces. The builder groups the faces by plane, unions the coplanar ones and
 * cuts openings out of them in 2D, then triangulates. Because coplanar faces are
 * merged before anything is drawn, a wall corner or a T-join has one face where the
 * two walls are flush, so the ghost view shows no doubled translucency there.
 *
 * Edges are not taken from the triangles (that would show triangulation diagonals and
 * the seams between walls) but from the outlines of the merged faces, then
 * deduplicated, so each crease is one line.
 *
 * Faces belong to an "owner" (a wall id, a role like "frame"). Each owner gets its own
 * geometry, so the viewer can switch walls between solid and ghost one by one while
 * the outline of a merged face is still computed across owners.
 */
import * as THREE from 'three';
import type { Vec2, Vec3 } from '../house/types';
import { ccw, cw, difference, pointInRings, rings as flatRings, union, type PolyWithHoles, type Ring } from './clip';

export interface HalfSpace {
  /** Inside where n·p <= d. */
  n: Vec3;
  d: number;
}

/** A convex volume (an intersection of half-spaces) that is cut out of faces. */
export interface Cutter {
  planes: HalfSpace[];
}

export interface OwnerGeometry {
  /** Triangle positions, xyz per vertex, non-indexed. */
  positions: number[];
  normals: number[];
  /** Line segment endpoints, xyz pairs. */
  edges: number[];
}

interface OwnerFaces {
  cut: Ring[];
  fixed: Ring[];
  /** False when every face added to this plane asked for no outline edges. */
  edges: boolean;
}

interface PlaneGroup {
  n: THREE.Vector3;
  d: number;
  u: THREE.Vector3;
  v: THREE.Vector3;
  owners: Map<string, OwnerFaces>;
}

const PLANE_DOT_TOL = 1 - 1e-6;
const PLANE_D_TOL = 0.05;

export interface AddOptions {
  /** Not cut by cutters (the reveals of an opening lie exactly on its cutter). */
  noCut?: boolean;
  /** No outline edges: a facet of a curved surface, whose seams are not drawn. */
  noEdges?: boolean;
}

export class PlanarBuilder {
  private groups: PlaneGroup[] = [];
  private cutters: Cutter[] = [];

  /**
   * Adds a planar face. The outer ring runs counter-clockwise seen from the front,
   * so the face normal follows the right-hand rule.
   */
  add(owner: string, outer: Vec3[], holes: Vec3[][] = [], opts: AddOptions = {}): void {
    if (outer.length < 3) return;
    const n = newellNormal(outer);
    const len = n.length();
    if (len < 1e-6) return;
    n.divideScalar(len);
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of outer) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    const d = (n.x * cx + n.y * cy + n.z * cz) / outer.length;
    const g = this.group(n, d);
    const toPlane = (r: Vec3[]): Ring => r.map((p) => [dot3(p, g.u), dot3(p, g.v)] as Vec2);
    let faces = g.owners.get(owner);
    if (!faces) {
      faces = { cut: [], fixed: [], edges: false };
      g.owners.set(owner, faces);
    }
    if (!opts.noEdges) faces.edges = true;
    const target = opts.noCut ? faces.fixed : faces.cut;
    target.push(ccw(toPlane(outer)));
    for (const h of holes) if (h.length >= 3) target.push(cw(toPlane(h)));
  }

  addCutter(c: Cutter): void {
    this.cutters.push(c);
  }

  /** Convenience: a closed prism from a plan region, between two heights. */
  addPrism(owner: string, polys: PolyWithHoles[], z0: number, z1: number, opts: AddOptions = {}): void {
    for (const p of polys) {
      const lift = (r: Ring, z: number): Vec3[] => r.map(([x, y]) => [x, y, z] as Vec3);
      const outer = ccw(p.outer);
      const holes = p.holes.map(cw);
      this.add(owner, lift(outer, z1), holes.map((h) => lift(h, z1)), opts);
      this.add(owner, lift([...outer].reverse(), z0), holes.map((h) => lift([...h].reverse(), z0)), opts);
      for (const r of [outer, ...holes]) {
        for (let i = 0; i < r.length; i++) {
          const a = r[i];
          const b = r[(i + 1) % r.length];
          this.add(owner, [
            [a[0], a[1], z0],
            [b[0], b[1], z0],
            [b[0], b[1], z1],
            [a[0], a[1], z1],
          ], [], opts);
        }
      }
    }
  }

  build(): Map<string, OwnerGeometry> {
    const out = new Map<string, OwnerGeometry>();
    const rawEdges = new Map<string, number[]>();
    const get = (owner: string) => {
      let g = out.get(owner);
      if (!g) {
        g = { positions: [], normals: [], edges: [] };
        out.set(owner, g);
        rawEdges.set(owner, []);
      }
      return g;
    };

    for (const g of this.groups) {
      const all: Ring[] = [];
      for (const f of g.owners.values()) all.push(...f.cut, ...f.fixed);
      const cuts = this.cutSections(g, all);

      const ownerPolys = new Map<string, PolyWithHoles[]>();
      for (const [owner, f] of g.owners) {
        let polys: PolyWithHoles[];
        if (cuts.length && f.cut.length) {
          const kept = difference(f.cut, cuts);
          polys = f.fixed.length ? union([...flatRings(kept), ...f.fixed]) : kept;
        } else {
          polys = union([...f.cut, ...f.fixed]);
        }
        if (polys.length) ownerPolys.set(owner, polys);
      }
      if (ownerPolys.size === 0) continue;

      // Faces.
      for (const [owner, polys] of ownerPolys) {
        const geo = get(owner);
        for (const p of polys) triangulateInto(geo, g, p);
      }

      // Edges: the outline of the union over all owners that draw edges here, each piece
      // assigned to the owner whose face lies inside it.
      const ownerRings = new Map<string, Ring[]>();
      for (const [owner, polys] of ownerPolys) if (g.owners.get(owner)!.edges) ownerRings.set(owner, flatRings(polys));
      if (ownerRings.size === 0) continue;
      const owners = [...ownerRings.keys()];
      const merged = owners.length === 1 ? ownerPolys.get(owners[0])! : union([...ownerRings.values()].flat());
      const splitVerts: Vec2[] = owners.length > 1 ? [...ownerRings.values()].flat(2) as unknown as Vec2[] : [];
      for (const r of flatRings(merged)) {
        for (let i = 0; i < r.length; i++) {
          const a = r[i];
          const b = r[(i + 1) % r.length];
          if (owners.length === 1) {
            pushEdge(rawEdges.get(owners[0])!, g, a, b);
            continue;
          }
          for (const [s0, s1] of splitSegment(a, b, splitVerts)) {
            const mx = (s0[0] + s1[0]) / 2;
            const my = (s0[1] + s1[1]) / 2;
            const ex = s1[0] - s0[0];
            const ey = s1[1] - s0[1];
            const el = Math.hypot(ex, ey) || 1;
            // The region lies left of every ring edge (outer CCW, holes CW).
            const probe: Vec2 = [mx - (ey / el) * 0.05, my + (ex / el) * 0.05];
            let owner = owners[0];
            for (const o of owners) {
              if (pointInRings(probe, ownerRings.get(o)!)) {
                owner = o;
                break;
              }
            }
            get(owner);
            pushEdge(rawEdges.get(owner)!, g, s0, s1);
          }
        }
      }
    }

    for (const [owner, segs] of rawEdges) out.get(owner)!.edges = mergeSegments(segs);
    return out;
  }

  private group(n: THREE.Vector3, d: number): PlaneGroup {
    for (const g of this.groups) {
      if (g.n.dot(n) > PLANE_DOT_TOL && Math.abs(g.d - d) < PLANE_D_TOL) return g;
    }
    const u = new THREE.Vector3();
    if (Math.abs(n.z) > 0.999) u.set(1, 0, 0);
    else u.set(-n.y, n.x, 0).normalize(); // Z × n
    const v = new THREE.Vector3().crossVectors(n, u).normalize();
    const g: PlaneGroup = { n: n.clone(), d, u, v, owners: new Map() };
    this.groups.push(g);
    return g;
  }

  /** The cross-sections of the cutters with a plane, in the plane's 2D coordinates. */
  private cutSections(g: PlaneGroup, all: Ring[]): Ring[] {
    if (this.cutters.length === 0) return [];
    let minA = Infinity;
    let minB = Infinity;
    let maxA = -Infinity;
    let maxB = -Infinity;
    for (const r of all) {
      for (const [a, b] of r) {
        minA = Math.min(minA, a);
        maxA = Math.max(maxA, a);
        minB = Math.min(minB, b);
        maxB = Math.max(maxB, b);
      }
    }
    minA -= 10;
    minB -= 10;
    maxA += 10;
    maxB += 10;
    const big: Vec3[] = [
      lift(g, minA, minB),
      lift(g, maxA, minB),
      lift(g, maxA, maxB),
      lift(g, minA, maxB),
    ];
    const out: Ring[] = [];
    for (const c of this.cutters) {
      let poly = big;
      for (const hs of c.planes) {
        poly = clipPolygon(poly, hs);
        if (poly.length < 3) break;
      }
      if (poly.length < 3) continue;
      const ring = poly.map((p) => [dot3(p, g.u), dot3(p, g.v)] as Vec2);
      if (Math.abs(areaOf(ring)) < 0.01) continue;
      out.push(ccw(ring));
    }
    return out;
  }
}

function lift(g: PlaneGroup, a: number, b: number): Vec3 {
  return [
    g.n.x * g.d + g.u.x * a + g.v.x * b,
    g.n.y * g.d + g.u.y * a + g.v.y * b,
    g.n.z * g.d + g.u.z * a + g.v.z * b,
  ];
}

function dot3(p: Vec3, v: THREE.Vector3): number {
  return p[0] * v.x + p[1] * v.y + p[2] * v.z;
}

function newellNormal(r: Vec3[]): THREE.Vector3 {
  const n = new THREE.Vector3();
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    n.x += (a[1] - b[1]) * (a[2] + b[2]);
    n.y += (a[2] - b[2]) * (a[0] + b[0]);
    n.z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return n;
}

function areaOf(r: Ring): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return a / 2;
}

/** Sutherland–Hodgman against one half-space. Points on the plane count as inside. */
function clipPolygon(poly: Vec3[], hs: HalfSpace): Vec3[] {
  const out: Vec3[] = [];
  const [nx, ny, nz] = hs.n;
  const side = (p: Vec3) => nx * p[0] + ny * p[1] + nz * p[2] - hs.d;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const sa = side(a);
    const sb = side(b);
    const ina = sa <= 1e-7;
    const inb = sb <= 1e-7;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = sa / (sa - sb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return out;
}

function triangulateInto(geo: OwnerGeometry, g: PlaneGroup, p: PolyWithHoles) {
  const contour = p.outer.map(([a, b]) => new THREE.Vector2(a, b));
  const holes = p.holes.map((h) => h.map(([a, b]) => new THREE.Vector2(a, b)));
  const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
  const verts = contour.concat(...holes);
  for (const t of tris) {
    let [i0, i1, i2] = t;
    const A = verts[i0];
    const B = verts[i1];
    const C = verts[i2];
    const cross = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
    if (Math.abs(cross) < 1e-9) continue;
    if (cross < 0) [i1, i2] = [i2, i1];
    for (const i of [i0, i1, i2]) {
      const q = lift(g, verts[i].x, verts[i].y);
      geo.positions.push(q[0], q[1], q[2]);
      geo.normals.push(g.n.x, g.n.y, g.n.z);
    }
  }
}

function pushEdge(target: number[], g: PlaneGroup, a: Vec2, b: Vec2) {
  const p = lift(g, a[0], a[1]);
  const q = lift(g, b[0], b[1]);
  target.push(p[0], p[1], p[2], q[0], q[1], q[2]);
}

/** Splits segment a→b at every point of `pts` that lies on it. */
function splitSegment(a: Vec2, b: Vec2, pts: Vec2[]): [Vec2, Vec2][] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-8) return [];
  const len = Math.sqrt(l2);
  const ts: number[] = [];
  for (const p of pts) {
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
    if (t <= 1e-6 || t >= 1 - 1e-6) continue;
    const dist = Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len;
    if (dist < 0.02) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const out: [Vec2, Vec2][] = [];
  let prev = 0;
  for (const t of [...ts, 1]) {
    if ((t - prev) * len < 0.01) continue;
    out.push([
      [a[0] + dx * prev, a[1] + dy * prev],
      [a[0] + dx * t, a[1] + dy * t],
    ]);
    prev = t;
  }
  return out;
}

/** Merges collinear overlapping segments, so a crease shared by two faces is one line. */
export function mergeSegments(segs: number[]): number[] {
  const lines = new Map<string, { dir: Vec3; p0: Vec3; iv: [number, number][] }>();
  for (let i = 0; i < segs.length; i += 6) {
    const a: Vec3 = [segs[i], segs[i + 1], segs[i + 2]];
    const b: Vec3 = [segs[i + 3], segs[i + 4], segs[i + 5]];
    let dx = b[0] - a[0];
    let dy = b[1] - a[1];
    let dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) continue;
    dx /= len;
    dy /= len;
    dz /= len;
    const flip = dx < -1e-9 || (Math.abs(dx) <= 1e-9 && (dy < -1e-9 || (Math.abs(dy) <= 1e-9 && dz < 0)));
    if (flip) {
      dx = -dx;
      dy = -dy;
      dz = -dz;
    }
    const ta = a[0] * dx + a[1] * dy + a[2] * dz;
    const tb = b[0] * dx + b[1] * dy + b[2] * dz;
    const p0: Vec3 = [a[0] - dx * ta, a[1] - dy * ta, a[2] - dz * ta];
    const key = [dx, dy, dz].map((v) => Math.round(v * 2000)).join(',') + '|' + p0.map((v) => Math.round(v * 10)).join(',');
    let line = lines.get(key);
    if (!line) {
      line = { dir: [dx, dy, dz], p0, iv: [] };
      lines.set(key, line);
    }
    line.iv.push(ta < tb ? [ta, tb] : [tb, ta]);
  }
  const out: number[] = [];
  for (const { dir, p0, iv } of lines.values()) {
    iv.sort((x, y) => x[0] - y[0]);
    let [s, e] = iv[0];
    const emit = (t0: number, t1: number) => {
      out.push(p0[0] + dir[0] * t0, p0[1] + dir[1] * t0, p0[2] + dir[2] * t0, p0[0] + dir[0] * t1, p0[1] + dir[1] * t1, p0[2] + dir[2] * t1);
    };
    for (let i = 1; i < iv.length; i++) {
      if (iv[i][0] <= e + 0.01) e = Math.max(e, iv[i][1]);
      else {
        emit(s, e);
        [s, e] = iv[i];
      }
    }
    emit(s, e);
  }
  return out;
}

/** An oriented box as a cutter: centre, three unit axes and half extents. */
export function boxCutter(c: Vec3, axes: [Vec3, Vec3, Vec3], half: [number, number, number]): Cutter {
  const planes: HalfSpace[] = [];
  for (let i = 0; i < 3; i++) {
    const e = axes[i];
    const ec = e[0] * c[0] + e[1] * c[1] + e[2] * c[2];
    planes.push({ n: e, d: ec + half[i] });
    planes.push({ n: [-e[0], -e[1], -e[2]], d: -ec + half[i] });
  }
  return { planes };
}
