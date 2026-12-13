/**
 * The generator: House → geometry and metadata, with no three.js objects and no
 * styling. The viewer turns this into meshes (viewer/model.ts).
 */
import type {
  House,
  Room,
  RoofOpening,
  Vec2,
  Vec3,
  WallOpening,
} from "../house/types";
import { isRoofOpening } from "../house/types";
import {
  area,
  ccw,
  cw,
  difference,
  intersection,
  interiorPoint,
  offset,
  pointInRings,
  rings as flatRings,
  union,
  type PolyWithHoles,
  type Ring,
} from "../geom/clip";
import { PlanarBuilder, type OwnerGeometry } from "../geom/planar";
import { buildLevelWalls, type FlushFloor } from "./walls";
import type { WallFrame } from "./wallFrame";
import { wallOpeningParts } from "./openings";
import { buildRoof, roofFrame, type RoofFrame } from "./roofs";
import { buildStair } from "./stairs";

export type ElementKind =
  "wall" | "opening" | "slab" | "roof" | "stair" | "room-floor";
export type SurfaceRole =
  | "wall"
  | "wall-exterior"
  | "slab"
  | "roof"
  | "stair"
  | "frame"
  | "leaf"
  | "glass";

export interface BuiltPart {
  role: SurfaceRole;
  geometry: OwnerGeometry;
}

/** A planar region used to decide whether an element stands between camera and focus. */
export interface Blocker {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
  rings: Ring[];
}

export interface Box {
  min: Vec3;
  max: Vec3;
}

/** A wall's frame, for dimensions: s along from→to, t across (left positive). */
export interface WallInfo {
  from: Vec2;
  to: Vec2;
  dir: Vec2;
  nrm: Vec2;
  len: number;
  tMin: number;
  tMax: number;
  baseZ: number;
  /** Top as [s, absolute z] points (one point when flat). */
  top: Vec2[];
  kind: string;
}

export interface OpeningInfo {
  type: string;
  panels: number;
  /** rectangle, triangle, sloped or round; roof windows are rectangles. */
  shape: string;
  /** Triangle and sloped: the end with the full `height`, where it is dimensioned. */
  tall?: "from" | "to";
  /** Wall openings: position in the host wall's frame and absolute heights. */
  wall?: { s0: number; s1: number; z0: number; z1: number; floorZ: number };
  /** Roof windows: centre, in-plane axes and size. */
  roof?: {
    centre: Vec3;
    h: Vec3;
    s: Vec3;
    n: Vec3;
    width: number;
    length: number;
  };
}

export interface StairInfo {
  path: Vec2[];
  width: number;
  bottom: number;
  top: number;
}

export interface BuiltElement {
  id: string;
  kind: ElementKind;
  name?: string;
  levelIndex: number;
  parts: BuiltPart[];
  /** Openings: the wall or roof they sit in. */
  host?: string;
  blocker?: Blocker;
  bbox: Box;
  wall?: WallInfo;
  opening?: OpeningInfo;
  stair?: StairInfo;
}

/** What a horizontal cut through a level meets, for drawing the cut faces. */
export interface LevelSection {
  walls: {
    id: string;
    regions: PolyWithHoles[];
    baseZ: number;
    topMin: number;
    topMax: number;
  }[];
  openings: { rect: Ring; z0: number; z1: number }[];
  stairs: { treads: Ring[]; tops: number[]; bottom: number }[];
}

export interface BuiltRoom {
  room: Room;
  levelIndex: number;
  floorZ: number;
  ceilingZ: number;
  rings: Ring[];
  /** The room shrunk away from its walls, for standing in. */
  standRings: Ring[];
  interior: Vec2 | null;
  /** A terrace or the plaats: no solid room, nothing ghosts while standing there. */
  outdoor: boolean;
  /** Elements drawn solid when this is the current (indoor) room. */
  members: Set<string>;
}

export interface BuiltHouse {
  name: string;
  levels: { id: string; name: string; elevation: number; height: number }[];
  elements: BuiltElement[];
  rooms: BuiltRoom[];
  bbox: Box;
  /** Plan outline of the floors below peil, where the ground stays open. */
  groundFootprint: Ring[];
  /** Per level index. */
  sections: LevelSection[];
  warnings: string[];
}

export function buildHouse(house: House): BuiltHouse {
  const warnings: string[] = [];
  const levelIndex = new Map(house.levels.map((l, i) => [l.id, i]));
  const elements: BuiltElement[] = [];
  const frames = new Map<string, WallFrame>();
  const footprints = new Map<string, PolyWithHoles[]>();

  // --- walls and their openings ------------------------------------------------
  const wallOpenings = house.openings.filter(
    (o): o is WallOpening => !isRoofOpening(o),
  );
  const floors: (FlushFloor & { flush: Ring[] })[] = house.slabs.map((s) => ({
    flush: [],
    id: s.id,
    z: house.levels[levelIndex.get(s.level)!].elevation + s.top,
    cover: flatRings(difference([ccw(s.outline), ...s.holes.map(cw)], [])),
  }));
  const floorParts = new Map<string, OwnerGeometry[]>();
  const sections: LevelSection[] = house.levels.map(() => ({
    walls: [],
    openings: [],
    stairs: [],
  }));
  for (const level of house.levels) {
    const walls = house.walls.filter((w) => w.level === level.id);
    if (walls.length === 0) continue;
    const ids = new Set(walls.map((w) => w.id));
    let lw;
    try {
      lw = buildLevelWalls(
        walls,
        level,
        wallOpenings.filter((o) => ids.has(o.wall)),
        floors,
      );
    } catch (e) {
      warnings.push(`walls of level ${level.id}: ${(e as Error).message}`);
      continue;
    }
    for (const fl of floors) fl.flush.push(...(lw.flush.get(fl.id) ?? []));
    for (const [owner, geo] of lw.geometry) {
      if (!owner.startsWith("floor:")) continue;
      const id = owner.slice(6);
      floorParts.set(id, [...(floorParts.get(id) ?? []), geo]);
    }
    const li = levelIndex.get(level.id)!;
    for (const f of lw.frames) {
      frames.set(f.wall.id, f);
      footprints.set(f.wall.id, lw.footprints.get(f.wall.id)!);
      sections[li].walls.push({
        id: f.wall.id,
        regions: lw.regions.get(f.wall.id) ?? [],
        baseZ: f.baseZ,
        topMin: f.topMin,
        topMax: f.topMax,
      });
      const geo = lw.geometry.get(f.wall.id);
      if (!geo) continue;
      elements.push({
        id: f.wall.id,
        kind: "wall",
        name: f.wall.name,
        levelIndex: levelIndex.get(level.id)!,
        parts: [
          {
            role: f.wall.kind === "exterior" ? "wall-exterior" : "wall",
            geometry: geo,
          },
        ],
        blocker: wallBlocker(f),
        bbox: bboxOf([geo]),
        wall: {
          from: f.a,
          to: f.b,
          dir: f.dir,
          nrm: f.nrm,
          len: f.len,
          tMin: f.tMin,
          tMax: f.tMax,
          baseZ: f.baseZ,
          top: f.wall.top
            ? [0, f.len, ...f.breaks.filter((s) => s > 0 && s < f.len)]
                .sort((a, b) => a - b)
                .map((s) => [s, f.topAt(s)] as Vec2)
            : [[0, f.topMax]],
          kind: f.wall.kind,
        },
      });
    }
  }
  for (const o of wallOpenings) {
    const f = frames.get(o.wall);
    if (!f) continue;
    if (o.offset < -1 || o.offset + o.width > f.len + 1)
      warnings.push(`opening ${o.id}: runs past the end of wall ${o.wall}`);
    const z0 = f.level.elevation + o.sill;
    const li = levelIndex.get(f.level.id)!;
    sections[li].openings.push({
      rect: ccw([
        f.at(o.offset, f.tMin - 1),
        f.at(o.offset + o.width, f.tMin - 1),
        f.at(o.offset + o.width, f.tMax + 1),
        f.at(o.offset, f.tMax + 1),
      ]),
      z0,
      z1: z0 + o.height,
    });
    const parts = wallOpeningParts(f, o);
    if (!parts) continue;
    const list = partsOf(parts);
    if (list.length === 0) continue;
    elements.push({
      id: o.id,
      kind: "opening",
      name: o.name,
      levelIndex: li,
      parts: list,
      host: o.wall,
      bbox: bboxOf(list.map((p) => p.geometry)),
      opening: {
        type: o.type,
        panels: o.panels,
        shape: o.shape,
        tall: o.tall,
        wall: {
          s0: o.offset,
          s1: o.offset + o.width,
          z0,
          z1: z0 + o.height,
          floorZ: f.level.elevation,
        },
      },
    });
  }

  // --- slabs ------------------------------------------------------------------
  for (const slab of house.slabs) {
    const level = house.levels[levelIndex.get(slab.level)!];
    const top = level.elevation + slab.top;
    const bottom = top - slab.thickness;
    // Walls that run through the slab's full thickness keep their faces; the slab
    // stops at them, so the two never overlap.
    const through: Ring[] = [];
    for (const [id, fp] of footprints) {
      const f = frames.get(id)!;
      if (f.baseZ <= bottom + 1 && f.topMax >= top - 1)
        through.push(...footprintReaching(f, fp, top - 1));
    }
    const outline = [ccw(slab.outline), ...slab.holes.map(cw)];
    const region = difference(outline, through);
    if (region.length === 0) continue;
    const b = new PlanarBuilder();
    b.addPrism(slab.id, region, bottom, top);
    const geo = b.build().get(slab.id);
    if (!geo) continue;
    const flush = floorParts.get(slab.id) ?? [];
    elements.push({
      id: slab.id,
      kind: "slab",
      name: slab.name,
      levelIndex: levelIndex.get(slab.level)!,
      parts: [geo, ...flush].map((g) => ({
        role: "slab" as const,
        geometry: g,
      })),
      blocker: {
        origin: [0, 0, (top + bottom) / 2],
        u: [1, 0, 0],
        v: [0, 1, 0],
        n: [0, 0, 1],
        rings: outline,
      },
      bbox: bboxOf([geo]),
    });
  }

  // --- roofs ------------------------------------------------------------------
  const roofOpenings = house.openings.filter(isRoofOpening);
  for (const roof of house.roofs) {
    const built = buildRoof(
      roof,
      roofOpenings.filter((o: RoofOpening) => o.roof === roof.id),
    );
    const f = built.frame;
    const o = roof.outline[0];
    elements.push({
      id: roof.id,
      kind: "roof",
      name: roof.name,
      levelIndex: house.levels.length,
      parts: [{ role: "roof", geometry: built.geometry }],
      blocker: {
        origin: o,
        u: f.h,
        v: f.s,
        n: f.n,
        rings: [
          roof.outline.map(
            (p) => [dot(sub(p, o), f.h), dot(sub(p, o), f.s)] as Vec2,
          ),
        ],
      },
      bbox: bboxOf([built.geometry]),
    });
    for (const w of built.windows) {
      const list = partsOf(w.parts);
      const at = w.opening.at;
      elements.push({
        id: w.opening.id,
        kind: "opening",
        name: w.opening.name,
        levelIndex: house.levels.length,
        parts: list,
        host: roof.id,
        bbox: bboxOf(list.map((p) => p.geometry)),
        opening: {
          type: w.opening.type,
          panels: w.opening.panels,
          shape: "rectangle",
          roof: {
            centre: [at[0], at[1], f.zAt(at[0], at[1])],
            h: f.h,
            s: f.s,
            n: f.n,
            width: w.opening.width,
            length: w.opening.length,
          },
        },
      });
    }
  }

  // --- stairs -----------------------------------------------------------------
  const stairTreads = new Map<string, Ring[]>();
  for (const st of house.stairs) {
    const built = buildStair(st);
    stairTreads.set(st.id, built.treads);
    let li = 0;
    house.levels.forEach((l, i) => {
      if (l.elevation <= st.bottom + 1) li = i;
    });
    sections[li].stairs.push({
      treads: built.treads,
      tops: built.tops,
      bottom: st.bottom,
    });
    elements.push({
      id: st.id,
      kind: "stair",
      name: st.name,
      levelIndex: li,
      parts: [{ role: "stair", geometry: built.geometry }],
      bbox: bboxOf([built.geometry]),
      stair: { path: st.path, width: st.width, bottom: st.bottom, top: st.top },
    });
  }

  // --- rooms ------------------------------------------------------------------
  const rooms: BuiltRoom[] = [];
  for (const room of house.rooms) {
    const li = levelIndex.get(room.level)!;
    const level = house.levels[li];
    const floorZ = level.elevation + room.floor;
    const ceilingZ = level.elevation + room.ceiling;
    const rr = [ccw(room.outline)];
    const roomArea = Math.max(1, area(union(rr)));
    const members = new Set<string>();
    if (!room.outdoor) collectMembers();

    function collectMembers() {
      const band = difference(
        flatRings(offset(rr, 4)),
        flatRings(offset(rr, -4)),
      );
      const bandRings = flatRings(band);
      for (const [id, fp] of footprints) {
        const f = frames.get(id)!;
        const overlap =
          Math.min(f.topMax, ceilingZ) - Math.max(f.baseZ, floorZ);
        if (overlap >= 50 && area(intersection(flatRings(fp), bandRings)) > 100)
          members.add(id);
      }
      for (const slab of house.slabs) {
        const sl = house.levels[levelIndex.get(slab.level)!];
        const top = sl.elevation + slab.top;
        if (Math.abs(top - floorZ) > 5) continue;
        const region = difference(
          [ccw(slab.outline), ...slab.holes.map(cw)],
          [],
        );
        if (area(intersection(flatRings(region), rr)) > 0.2 * roomArea)
          members.add(slab.id);
      }
      for (const st of house.stairs) {
        if (st.top < floorZ + 10 || st.bottom > ceilingZ - 10) continue;
        const treads = stairTreads.get(st.id) ?? [];
        if (
          treads.length &&
          area(intersection(flatRings(union(treads)), rr)) > 100
        )
          members.add(st.id);
      }
      // Openings follow their host wall; recorded so lookups stay simple.
      for (const e of elements)
        if (e.kind === "opening" && e.host && members.has(e.host))
          members.add(e.id);
    }

    // Somewhere to stand: away from the walls and off any stair.
    const stairsHere: Ring[] = [];
    for (const st of house.stairs) {
      if (st.top < floorZ + 10 || st.bottom > ceilingZ - 10) continue;
      for (const t of stairTreads.get(st.id) ?? []) stairsHere.push(ccw(t));
    }
    const floorArea = stairsHere.length
      ? flatRings(difference(rr, flatRings(offset(stairsHere, 25))))
      : rr;
    let standRings = flatRings(offset(floorArea, -45));
    if (standRings.length === 0) standRings = flatRings(offset(floorArea, -15));
    if (standRings.length === 0) standRings = rr;
    rooms.push({
      room,
      levelIndex: li,
      floorZ,
      ceilingZ,
      rings: rr,
      standRings,
      interior: interiorPoint(standRings) ?? interiorPoint(rr),
      outdoor: room.outdoor,
      members,
    });
  }

  // Without slabs, rooms get a floor of their own so there is something to stand on.
  if (house.slabs.length === 0) {
    for (const r of rooms) {
      const b = new PlanarBuilder();
      const id = `${r.room.id}-vloer`;
      b.addPrism(id, union(r.rings), r.floorZ - 2, r.floorZ);
      const geo = b.build().get(id);
      if (!geo) continue;
      elements.push({
        id,
        kind: "room-floor",
        levelIndex: r.levelIndex,
        parts: [{ role: "slab", geometry: geo }],
        bbox: bboxOf([geo]),
      });
      r.members.add(id);
    }
  }

  // Where a wall ends flush in a floor, the seam between them is not an edge.
  // Only at a wall's top or a slab's top: a wall's foot on a floor is a real corner.
  for (const e of elements) {
    const zs =
      e.kind === "slab"
        ? [e.bbox.max[2]]
        : e.kind === "wall" && e.wall
          ? flatTops(e.wall.top)
          : [];
    for (const z of zs)
      for (const part of e.parts)
        part.geometry.edges = dropFlushEdges(part.geometry.edges, floors, z);
  }

  // An edge inside a roof's slab is never seen, but the roof's slope-scaled depth
  // offset lets one a few cm under its face through at a grazing look. Drop those.
  const roofFrames = house.roofs.map((r) => roofFrame(r));
  for (const e of elements) {
    if (
      e.kind !== "wall" &&
      e.kind !== "slab" &&
      e.kind !== "stair" &&
      e.kind !== "room-floor"
    )
      continue;
    for (const part of e.parts)
      part.geometry.edges = dropInsideRoofs(part.geometry.edges, roofFrames);
  }

  const bbox = bboxOf(elements.flatMap((e) => e.parts.map((p) => p.geometry)));
  // The ground stays open only where a floor lies below peil (the zitkuil); elsewhere
  // it runs under the house and covers gaps between floors.
  const groundZ = house.levels[0]?.elevation ?? 0;
  const groundRings: Ring[] = [];
  for (const s of house.slabs) {
    const sl = house.levels[levelIndex.get(s.level)!];
    if (sl.elevation + s.top < groundZ - 1) groundRings.push(ccw(s.outline));
  }
  return {
    name: house.name,
    levels: house.levels.map((l) => ({
      id: l.id,
      name: l.name,
      elevation: l.elevation,
      height: l.height,
    })),
    elements,
    rooms,
    bbox,
    groundFootprint: flatRings(union(groundRings)),
    sections,
    warnings,
  };
}

/**
 * Cuts out the stretches of edges that run inside a roof's slab, at least `margin`
 * under its top face and over its underside. An edge on the top face itself stays.
 */
function dropInsideRoofs(
  edges: number[],
  roofs: RoofFrame[],
  margin = 0.5,
): number[] {
  let segs = edges;
  for (const f of roofs) {
    const ring = f.roof.outline.map(([x, y]) => [x, y] as Vec2);
    const orient =
      Math.sign(
        ring.reduce((acc, p, j) => {
          const q = ring[(j + 1) % ring.length];
          return acc + p[0] * q[1] - q[0] * p[1];
        }, 0),
      ) || 1;
    const out: number[] = [];
    for (let i = 0; i < segs.length; i += 6) {
      const a = segs.slice(i, i + 3);
      const b = segs.slice(i + 3, i + 6);
      let t0 = 0;
      let t1 = 1;
      // Keeps the part of [t0, t1] where g, linear from g0 at a to g1 at b, is >= 0.
      const keep = (g0: number, g1: number) => {
        if (g0 < 0 && g1 < 0) t1 = -1;
        else if (g0 < 0) t0 = Math.max(t0, g0 / (g0 - g1));
        else if (g1 < 0) t1 = Math.min(t1, g0 / (g0 - g1));
      };
      const depth = (p: number[]) =>
        f.d - (f.n[0] * p[0] + f.n[1] * p[1] + f.n[2] * p[2]);
      keep(depth(a) - margin, depth(b) - margin);
      keep(
        f.roof.thickness - margin - depth(a),
        f.roof.thickness - margin - depth(b),
      );
      for (let j = 0; j < ring.length; j++) {
        const [p, q] = [ring[j], ring[(j + 1) % ring.length]];
        const side = (r: number[]) =>
          orient *
          ((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
        keep(side(a), side(b));
      }
      if (t1 - t0 < 1e-6) {
        out.push(...a, ...b);
        continue;
      }
      const at = (t: number) => a.map((v, k) => v + t * (b[k] - v));
      if (t0 > 1e-6) out.push(...a, ...at(t0));
      if (t1 < 1 - 1e-6) out.push(...at(t1), ...b);
    }
    segs = out;
  }
  return segs;
}

/** The heights of a wall top's level stretches (one for a flat top). */
function flatTops(top: Vec2[]): number[] {
  if (top.length === 1) return [top[0][1]];
  const zs = new Set<number>();
  for (let i = 0; i + 1 < top.length; i++)
    if (Math.abs(top[i][1] - top[i + 1][1]) < 0.01) zs.add(top[i][1]);
  return [...zs];
}

/**
 * The part of a wall's footprint where its top reaches `z`: all of it for a flat top,
 * the stretches of a sloped or stepped top that stand at or above it. A stretch at an
 * end of the wall runs on past it, as the footprint does at a corner.
 */
function footprintReaching(
  f: WallFrame,
  fp: PolyWithHoles[],
  z: number,
): Ring[] {
  if (f.topMin >= z) return flatRings(fp);
  const ss = [0, f.len, ...f.breaks.filter((s) => s > 0 && s < f.len)].sort(
    (a, b) => a - b,
  );
  const spans: [number, number][] = [];
  for (let i = 0; i + 1 < ss.length; i++) {
    const [s0, s1] = [ss[i], ss[i + 1]];
    const [z0, z1] = [f.topAt(s0), f.topAt(s1)];
    if (z0 < z && z1 < z) continue;
    // A crossing within 1 cm of a bend snaps to it, so the slab's cut meets the wall's
    // top strips vertex for vertex (no T-junction cracks along the seam).
    let cross = s0 + ((z - z0) / (z1 - z0)) * (s1 - s0);
    if (Math.abs(cross - s1) <= 1.01) cross = s1;
    else if (Math.abs(cross - s0) <= 1.01) cross = s0;
    const span: [number, number] = [z0 < z ? cross : s0, z1 < z ? cross : s1];
    const last = spans[spans.length - 1];
    if (last && Math.abs(last[1] - span[0]) < 1e-6) last[1] = span[1];
    else spans.push(span);
  }
  const BIG = 1e4;
  return spans.flatMap(([u0, u1]) => {
    const s0 = u0 <= 0 ? -BIG : u0;
    const s1 = u1 >= f.len ? BIG : u1;
    const strip = ccw([
      f.at(s0, -BIG),
      f.at(s1, -BIG),
      f.at(s1, BIG),
      f.at(s0, BIG),
    ]);
    return flatRings(intersection(flatRings(fp), [strip]));
  });
}

/** Drops horizontal edges lying in a floor's top with that floor on both sides. */
function dropFlushEdges(
  edges: number[],
  floors: (FlushFloor & { flush: Ring[] })[],
  atZ: number,
): number[] {
  const out: number[] = [];
  for (let i = 0; i < edges.length; i += 6) {
    const [ax, ay, az, bx, by, bz] = edges.slice(i, i + 6);
    let keep = true;
    if (Math.abs(az - bz) < 0.01 && Math.abs(az - atZ) < 0.5) {
      const dx = bx - ax;
      const dy = by - ay;
      const l = Math.hypot(dx, dy);
      if (l > 0.01) {
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        const ox = (-dy / l) * 1;
        const oy = (dx / l) * 1;
        for (const fl of floors) {
          if (Math.abs(fl.z - az) > 0.5 || fl.flush.length === 0) continue;
          const p1: Vec2 = [mx + ox, my + oy];
          const p2: Vec2 = [mx - ox, my - oy];
          if (
            pointInRings(p1, fl.cover) &&
            pointInRings(p2, fl.cover) &&
            (pointInRings(p1, fl.flush) || pointInRings(p2, fl.flush))
          ) {
            keep = false;
            break;
          }
        }
      }
    }
    if (keep) out.push(ax, ay, az, bx, by, bz);
  }
  return out;
}

function partsOf(parts: Map<string, OwnerGeometry>): BuiltPart[] {
  const out: BuiltPart[] = [];
  for (const role of ["frame", "leaf", "glass"] as const) {
    const g = parts.get(role);
    if (g && g.positions.length) out.push({ role, geometry: g });
  }
  return out;
}

function wallBlocker(f: WallFrame): Blocker {
  const tc = (f.tMin + f.tMax) / 2;
  const origin = f.at3(0, tc, 0);
  const u: Vec3 = [f.dir[0], f.dir[1], 0];
  const ss = [0, f.len, ...f.breaks.filter((s) => s > 0 && s < f.len)].sort(
    (a, b) => a - b,
  );
  const ring: Ring = [
    [0, f.baseZ],
    [f.len, f.baseZ],
    ...ss.reverse().map((s) => [s, f.topAt(s)] as Vec2),
  ];
  return {
    origin,
    u,
    v: [0, 0, 1],
    n: [f.dir[1], -f.dir[0], 0],
    rings: [ring],
  };
}

function bboxOf(geos: OwnerGeometry[]): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const g of geos) {
    const p = g.positions;
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[i + k]);
        max[k] = Math.max(max[k], p[i + k]);
      }
    }
  }
  if (!Number.isFinite(min[0])) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
