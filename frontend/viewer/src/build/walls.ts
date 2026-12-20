/**
 * Walls of one level as clean solids.
 *
 * 1. Footprints: each wall is a rectangle in plan. Where walls share an endpoint the
 *    rectangles are mitred against their neighbours, and the junction gets a filler
 *    polygon (a T or X of walls meeting at one point). A wall ending on another wall
 *    (a T-join) is extended into the host's middle.
 * 2. Partition: the footprints are made disjoint (taller walls claim overlaps first),
 *    so every point of plan belongs to exactly one wall.
 * 3. Faces: each region gets a top (sloped along a gable profile), a bottom, and side
 *    faces only where it borders the outside or a neighbour of a different height.
 * 4. Openings cut their boxes out of every face they cross and add their reveals. An
 *    opening inside a cladding goes through the cladding's panels too, which line their
 *    own hole for it: its reveals stop at the back of the panels.
 *
 * The faces go through PlanarBuilder, which merges what is coplanar, so a corner or a
 * T-join has no internal faces and no seam lines.
 */
import type { Level, Vec2, Vec3, Wall, WallOpening } from '../house/types';
import {
  difference,
  intersection,
  pointInRings,
  rings as flatRings,
  union,
  type PolyWithHoles,
  type Ring,
} from '../geom/clip';
import { boxCutter, PlanarBuilder, type OwnerGeometry } from '../geom/planar';
import { wallFrame, type WallFrame } from './wallFrame';
import { claddingOverlap, openingOutline } from './openings';

export interface LevelWalls {
  frames: WallFrame[];
  /** Full footprint of each wall, joins included (overlapping). */
  footprints: Map<string, PolyWithHoles[]>;
  /** Disjoint partition of the footprints. */
  regions: Map<string, PolyWithHoles[]>;
  geometry: Map<string, OwnerGeometry>;
  /** Per floor id: plan rings of wall tops that end flush in that floor. */
  flush: Map<string, Ring[]>;
}

const NODE_TOL = 1;

interface End {
  f: WallFrame;
  end: 0 | 1;
  p: Vec2;
  /** Direction away from the node, along the wall. */
  d: Vec2;
  /** Points on the left and right boundary (seen walking away from the node) at the node. */
  leftP: Vec2;
  rightP: Vec2;
  angle: number;
}

interface Corners {
  fromLo: Vec2;
  fromHi: Vec2;
  toLo: Vec2;
  toHi: Vec2;
}

/**
 * A floor whose top a wall may end flush with (the wall runs up through the slab).
 * That part of the wall's top is drawn as floor, under the owner `floor:<id>`.
 */
export interface FlushFloor {
  id: string;
  z: number;
  cover: Ring[];
}

export function buildLevelWalls(walls: Wall[], level: Level, openings: WallOpening[], floors: FlushFloor[] = []): LevelWalls {
  const frames = walls.map((w) => wallFrame(w, level));
  const corners: Corners[] = frames.map((f) => ({
    fromLo: f.at(0, f.tMin),
    fromHi: f.at(0, f.tMax),
    toLo: f.at(f.len, f.tMin),
    toHi: f.at(f.len, f.tMax),
  }));

  // --- joins ---------------------------------------------------------------
  const ends: End[] = [];
  frames.forEach((f) => {
    if (f.wall.shape === 'round') return;
    ends.push({ f, end: 0, p: f.a, d: f.dir, leftP: f.at(0, f.tMax), rightP: f.at(0, f.tMin), angle: Math.atan2(f.dir[1], f.dir[0]) });
    const back: Vec2 = [-f.dir[0], -f.dir[1]];
    ends.push({ f, end: 1, p: f.b, d: back, leftP: f.at(f.len, f.tMin), rightP: f.at(f.len, f.tMax), angle: Math.atan2(back[1], back[0]) });
  });
  const nodes: { p: Vec2; ends: End[] }[] = [];
  for (const e of ends) {
    const n = nodes.find((n) => Math.hypot(n.p[0] - e.p[0], n.p[1] - e.p[1]) < NODE_TOL);
    if (n) n.ends.push(e);
    else nodes.push({ p: e.p, ends: [e] });
  }

  const order = frames
    .map((f, i) => ({ f, i }))
    .sort((x, y) => y.f.topMax - x.f.topMax || y.f.wall.thickness - x.f.wall.thickness || x.i - y.i)
    .map((x) => x.i);
  const rank = new Map(order.map((idx, r) => [frames[idx], r]));
  const extra = new Map<WallFrame, Ring[]>();

  const setCorner = (e: End, side: 'left' | 'right', p: Vec2) => {
    const c = corners[frames.indexOf(e.f)];
    if (e.end === 0) {
      if (side === 'left') c.fromHi = p;
      else c.fromLo = p;
    } else if (side === 'left') c.toLo = p;
    else c.toHi = p;
  };

  for (const node of nodes) {
    if (node.ends.length >= 2) {
      const es = [...node.ends].sort((x, y) => x.angle - y.angle);
      const pts: Vec2[] = [];
      es.forEach((e, i) => {
        const ccwN = es[(i + 1) % es.length];
        const cwN = es[(i - 1 + es.length) % es.length];
        const maxDist = 3 * Math.max(e.f.wall.thickness, ccwN.f.wall.thickness, cwN.f.wall.thickness);
        const left = intersectLines(e.leftP, e.d, ccwN.rightP, ccwN.d);
        const right = intersectLines(e.rightP, e.d, cwN.leftP, cwN.d);
        const l = left && dist(left, node.p) < maxDist ? left : e.leftP;
        const r = right && dist(right, node.p) < maxDist ? right : e.rightP;
        setCorner(e, 'left', l);
        setCorner(e, 'right', r);
        pts.push(l, r);
      });
      const hull = convexHull(pts);
      if (hull.length >= 3 && Math.abs(ringArea(hull)) > 1) {
        const owner = es.map((e) => e.f).sort((x, y) => rank.get(x)! - rank.get(y)!)[0];
        extra.set(owner, [...(extra.get(owner) ?? []), hull]);
      }
    } else {
      // A lone end: is it a T-join onto another wall's body?
      const e = node.ends[0];
      const out: Vec2 = [-e.d[0], -e.d[1]];
      for (const h of frames) {
        if (h === e.f) continue;
        const s = h.along(e.p);
        const t = h.across(e.p);
        if (s < -NODE_TOL || s > h.len + NODE_TOL || t < h.tMin - NODE_TOL || t > h.tMax + NODE_TOL) continue;
        const rate = out[0] * h.nrm[0] + out[1] * h.nrm[1];
        if (Math.abs(rate) < 0.2) continue;
        const ext = ((h.tMin + h.tMax) / 2 - t) / rate;
        if (ext > 0 && ext < 2 * h.wall.thickness) {
          const c = corners[frames.indexOf(e.f)];
          const mv = (p: Vec2): Vec2 => [p[0] + out[0] * ext, p[1] + out[1] * ext];
          if (e.end === 0) {
            c.fromLo = mv(c.fromLo);
            c.fromHi = mv(c.fromHi);
          } else {
            c.toLo = mv(c.toLo);
            c.toHi = mv(c.toHi);
          }
        }
        break;
      }
    }
  }

  // --- footprints and partition ---------------------------------------------
  const footprints = new Map<string, PolyWithHoles[]>();
  frames.forEach((f, i) => {
    const c = corners[i];
    // A round wall is the circle (or stadium) inscribed in its rectangle.
    const th = f.tMax - f.tMin;
    const ring: Ring =
      f.wall.shape === 'round'
        ? openingOutline({ width: f.len, height: th, shape: 'round', radius: Math.min(f.len, th) / 2 }).map(([u, v]) => f.at(u, f.tMin + v))
        : [c.fromLo, c.toLo, c.toHi, c.fromHi];
    footprints.set(f.wall.id, union([orientCcw(ring), ...(extra.get(f) ?? []).map(orientCcw)]));
  });

  const regions = new Map<string, PolyWithHoles[]>();
  let taken: Ring[] = [];
  for (const idx of order) {
    const f = frames[idx];
    const fp = flatRings(footprints.get(f.wall.id)!);
    const region = taken.length ? difference(fp, taken) : union(fp);
    regions.set(f.wall.id, region);
    taken = flatRings(union([...taken, ...fp]));
  }

  // --- faces -----------------------------------------------------------------
  const builder = new PlanarBuilder();
  const flushRings = new Map<string, Ring[]>();
  const regionList = order
    .map((idx) => ({ f: frames[idx], rings: flatRings(regions.get(frames[idx].wall.id)!) }))
    .filter((r) => r.rings.length > 0);
  const allVerts: Vec2[] = regionList.flatMap((r) => r.rings.flat() as Vec2[]);

  for (const reg of regionList) {
    const { f } = reg;
    const id = f.wall.id;
    const polys = regions.get(id)!;

    // Bottom.
    for (const p of polys) {
      builder.add(
        id,
        [...p.outer].reverse().map(([x, y]) => [x, y, f.baseZ] as Vec3),
        p.holes.map((h) => [...h].reverse().map(([x, y]) => [x, y, f.baseZ] as Vec3)),
      );
    }

    // Top, in strips between the bends of the profile so each piece is planar.
    const strips = topStrips(f);
    for (const strip of strips) {
      let pieces = strip ? intersection(reg.rings, [strip]) : polys;
      const lift = (r: Ring) => r.map(([x, y]) => [x, y, f.topAt(f.along([x, y]))] as Vec3);
      // A level top (or level stretch of a profiled top) flush with a floor around it
      // reads as that floor.
      const zs = flatRings(pieces).flatMap((r) => r.map((p) => f.topAt(f.along(p))));
      const flatZ = zs.length > 0 && Math.max(...zs) - Math.min(...zs) < 0.01 ? zs[0] : null;
      if (flatZ !== null) {
        for (const fl of floors) {
          if (Math.abs(fl.z - flatZ) > 0.5 || pieces.length === 0) continue;
          const flush = intersection(flatRings(pieces), fl.cover);
          if (flush.length === 0) continue;
          for (const p of flush) builder.add(`floor:${fl.id}`, lift(p.outer), p.holes.map(lift));
          flushRings.set(fl.id, [...(flushRings.get(fl.id) ?? []), ...flatRings(flush)]);
          pieces = difference(flatRings(pieces), fl.cover);
        }
      }
      for (const p of pieces) builder.add(id, lift(p.outer), p.holes.map(lift));
    }

    // Sides: wherever the region borders the outside or a wall of another height.
    for (const r of reg.rings) {
      for (let i = 0; i < r.length; i++) {
        const a = r[i];
        const b = r[(i + 1) % r.length];
        for (const [p, q] of splitAt(a, b, allVerts)) {
          const ex = q[0] - p[0];
          const ey = q[1] - p[1];
          const el = Math.hypot(ex, ey);
          if (el < 0.05) continue;
          const mx = (p[0] + q[0]) / 2;
          const my = (p[1] + q[1]) / 2;
          // Outward is to the right of p→q.
          const probe: Vec2 = [mx + (ey / el) * 0.05, my - (ex / el) * 0.05];
          const nb = regionList.find((o) => o !== reg && pointInRings(probe, o.rings));
          sideFaces(builder, id, f, nb?.f ?? null, p, q);
        }
      }
    }
  }

  // --- openings ---------------------------------------------------------------
  const frameById = new Map(frames.map((f) => [f.wall.id, f]));
  for (const o of openings) {
    const f = frameById.get(o.wall);
    if (!f) continue;
    addOpeningCut(builder, f, o, revealSpan(f, openings.filter((c) => claddingOverlap(o, c) === 'inside')));
  }

  return { frames, footprints, regions, geometry: builder.build(), flush: flushRings };
}

/**
 * Across the wall, the span [ta, tb] an opening's reveals line: the wall's thickness, less
 * the depth of each cladding the opening lies inside.
 */
function revealSpan(f: WallFrame, claddings: WallOpening[]): [number, number] {
  let [ta, tb] = [f.tMin, f.tMax];
  for (const c of claddings) {
    if (c.face === 'left') tb = Math.min(tb, f.tMax - c.depth!);
    else ta = Math.max(ta, f.tMin + c.depth!);
  }
  return [ta, tb];
}

/** The opening's box, cut from the wall faces, and its four reveals, `span` across the wall. */
function addOpeningCut(builder: PlanarBuilder, f: WallFrame, o: WallOpening, span: [number, number]) {
  if (o.shape !== 'rectangle') {
    addShapedCut(builder, f, o, span);
    return;
  }
  const s0 = o.offset;
  const s1 = o.offset + o.width;
  const z0 = f.level.elevation + o.sill;
  const z1 = z0 + o.height;
  const topLow = Math.min(f.topAt(s0), f.topAt(s1), f.topAt((s0 + s1) / 2));
  const bottom = z0 <= f.baseZ + 0.5 ? Math.min(z0, f.baseZ) - 1 : z0;
  const top = z1 >= topLow - 0.5 ? Math.max(z1, f.topMax) + 1 : z1;
  // A cladding cuts only its own depth, from the face it is on (t runs to the left).
  const [t0, t1] =
    o.type !== 'cladding' ? [f.tMin - 1, f.tMax + 1] : o.face === 'left' ? [f.tMax - o.depth!, f.tMax + 1] : [f.tMin - 1, f.tMin + o.depth!];
  const c = f.at3((s0 + s1) / 2, (t0 + t1) / 2, (bottom + top) / 2);
  builder.addCutter(
    boxCutter(
      c,
      [
        [f.dir[0], f.dir[1], 0],
        [f.nrm[0], f.nrm[1], 0],
        [0, 0, 1],
      ],
      [(s1 - s0) / 2, (t1 - t0) / 2, (top - bottom) / 2],
    ),
  );
  // A cladding fills its recess itself: its reveals are only the `inset` it sits back.
  const inset = o.inset ?? 0;
  const [ta, tb] = o.type !== 'cladding' ? span : o.face === 'left' ? [f.tMax - inset, f.tMax] : [f.tMin, f.tMin + inset];
  if (tb - ta < 0.5) return;

  const id = f.wall.id;
  const zb = Math.max(z0, f.baseZ);
  const dir3: Vec3 = [f.dir[0], f.dir[1], 0];
  const jamb = (s: number, n: Vec3) => {
    const zt = Math.min(z1, f.topAt(s));
    if (zt - zb < 0.5) return;
    builder.add(id, oriented([f.at3(s, ta, zb), f.at3(s, tb, zb), f.at3(s, tb, zt), f.at3(s, ta, zt)], n), [], { noCut: true });
  };
  jamb(s0, dir3);
  jamb(s1, [-dir3[0], -dir3[1], 0]);
  if (z1 < topLow - 0.5) {
    builder.add(id, oriented([f.at3(s0, ta, z1), f.at3(s1, ta, z1), f.at3(s1, tb, z1), f.at3(s0, tb, z1)], [0, 0, -1]), [], { noCut: true });
  }
  if (z0 > f.baseZ + 0.5) {
    builder.add(id, oriented([f.at3(s0, ta, z0), f.at3(s1, ta, z0), f.at3(s1, tb, z0), f.at3(s0, tb, z0)], [0, 0, 1]), [], { noCut: true });
  }
}

/**
 * A triangle or round opening: its convex outline, as a prism through the wall, cut
 * from the wall faces, and a reveal along each edge. Like a rectangle, an outline that
 * reaches the wall's base or top runs past it, so no sliver of wall is left.
 */
function addShapedCut(builder: PlanarBuilder, f: WallFrame, o: WallOpening, [ta, tb]: [number, number]) {
  const z0 = f.level.elevation + o.sill;
  const atBase = z0 <= f.baseZ + 0.5;
  // Each vertex in (s, z), with the z the cutter uses and the z its reveal stops at. At
  // the base, the bottom edge's ends get a vertex 1 below it, so the outline's slopes
  // keep their angle; a vertex at the wall top is lifted past it.
  const ring = openingOutline(o);
  const low = Math.min(z0, f.baseZ) - 1;
  const pts: { s: number; z: number; reveal: number; moved: boolean }[] = [];
  ring.forEach(([u, v], i) => {
    const s = o.offset + u;
    const z = z0 + v;
    const top = f.topAt(s);
    const orig = z >= top - 0.5 ? { s, z: Math.max(z, top) + 1, reveal: Math.min(z, top), moved: true } : { s, z, reveal: z, moved: false };
    const onBottom = atBase && v < 1e-6;
    const lowered = { s, z: low, reveal: Math.max(z, f.baseZ), moved: true };
    if (onBottom && ring[(i + 1) % ring.length][1] < 1e-6) pts.push(orig, lowered);
    else if (onBottom && ring[(i + ring.length - 1) % ring.length][1] < 1e-6) pts.push(lowered, orig);
    else pts.push(orig);
  });

  const tc = (f.tMin + f.tMax) / 2;
  const half = (f.tMax - f.tMin) / 2 + 1;
  const nrm: Vec3 = [f.nrm[0], f.nrm[1], 0];
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const c = f.at3(o.offset, tc, z0);
  const planes = [
    { n: nrm, d: dot(nrm, c) + half },
    { n: [-nrm[0], -nrm[1], 0] as Vec3, d: -dot(nrm, c) + half },
  ];
  const id = f.wall.id;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const ds = b.s - a.s;
    const dz = b.z - a.z;
    const len = Math.hypot(ds, dz);
    if (len < 1e-6) continue;
    // CCW in (s, z): the outward normal is on the right of a→b.
    const n: Vec3 = [(f.dir[0] * dz) / len, (f.dir[1] * dz) / len, -ds / len];
    planes.push({ n, d: dot(n, f.at3(a.s, tc, a.z)) });

    if (a.moved && b.moved) continue;
    const ra = a.reveal;
    const rb = b.reveal;
    if (Math.hypot(ds, rb - ra) < 0.5 || tb - ta < 0.5) continue;
    const inward: Vec3 = [-n[0], -n[1], -n[2]];
    builder.add(id, oriented([f.at3(a.s, ta, ra), f.at3(b.s, ta, rb), f.at3(b.s, tb, rb), f.at3(a.s, tb, ra)], inward), [], { noCut: true });
  }
  builder.addCutter({ planes });
}

/**
 * The exposed part of the vertical face over plan edge p→q of `own`'s region: from
 * its base to its top, minus what the neighbour across the edge covers.
 */
function sideFaces(builder: PlanarBuilder, owner: string, own: WallFrame, nb: WallFrame | null, p: Vec2, q: Vec2) {
  const ts = [0, 1];
  for (const f of nb ? [own, nb] : [own]) {
    const ap = f.along(p);
    const aq = f.along(q);
    if (Math.abs(aq - ap) < 1e-6) continue;
    for (const s of f.breaks) {
      const t = (s - ap) / (aq - ap);
      if (t > 1e-6 && t < 1 - 1e-6) ts.push(t);
    }
  }
  ts.sort((x, y) => x - y);
  const L = dist(p, q);
  for (let i = 0; i + 1 < ts.length; i++) {
    const t0 = ts[i];
    const t1 = ts[i + 1];
    if ((t1 - t0) * L < 0.01) continue;
    const P: Vec2 = [p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0];
    const Q: Vec2 = [p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1];
    const l = (t1 - t0) * L;
    const trap = (f: WallFrame): Ring => [
      [0, f.baseZ],
      [l, f.baseZ],
      [l, f.topAt(f.along(Q))],
      [0, f.topAt(f.along(P))],
    ];
    const mine = trap(own);
    if (mine[2][1] <= own.baseZ && mine[3][1] <= own.baseZ) continue;
    const exposed = nb ? difference([mine], [trap(nb)]) : [{ outer: mine, holes: [] }];
    const lift = (r: Ring): Vec3[] =>
      r.map(([s, z]) => [P[0] + ((Q[0] - P[0]) * s) / l, P[1] + ((Q[1] - P[1]) * s) / l, z] as Vec3);
    // A round wall's side is facets of one curved surface: no seam lines between them.
    for (const e of exposed) builder.add(owner, lift(e.outer), e.holes.map(lift), { noEdges: own.wall.shape === 'round' });
  }
}

/** Plan strips between the bends of a wall's top profile, or [null] for a flat top. */
function topStrips(f: WallFrame): (Ring | null)[] {
  if (f.breaks.length === 0) return [null];
  const BIG = 1e4;
  const cuts = [-BIG, ...f.breaks.filter((s) => s > -BIG && s < BIG), BIG];
  const out: Ring[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const s0 = cuts[i];
    const s1 = cuts[i + 1];
    if (s1 - s0 < 0.01) continue;
    out.push(orientCcw([f.at(s0, -BIG), f.at(s1, -BIG), f.at(s1, BIG), f.at(s0, BIG)]));
  }
  return out;
}

/** Splits a→b at the points of `pts` that lie on it. */
function splitAt(a: Vec2, b: Vec2, pts: Vec2[]): [Vec2, Vec2][] {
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

function intersectLines(p: Vec2, d: Vec2, q: Vec2, e: Vec2): Vec2 | null {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-3) return null;
  const s = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  return [p[0] + d[0] * s, p[1] + d[1] * s];
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function ringArea(r: Ring): number {
  let s = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
  return s / 2;
}

function orientCcw(r: Ring): Ring {
  return ringArea(r) < 0 ? [...r].reverse() : r;
}

function convexHull(pts: Vec2[]): Ring {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Vec2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 1e-9) lower.pop();
    lower.push(q);
  }
  const upper: Vec2[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 1e-9) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Orders a planar quad so its normal points along `n`. */
export function oriented(r: Vec3[], n: Vec3): Vec3[] {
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
