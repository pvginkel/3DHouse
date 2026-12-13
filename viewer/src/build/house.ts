/**
 * The generator: House → geometry and metadata, with no three.js objects and no
 * styling. The viewer turns this into meshes (viewer/model.ts).
 */
import type { House, Room, RoofOpening, Vec2, Vec3, WallOpening } from '../house/types';
import { isRoofOpening } from '../house/types';
import {
  area,
  ccw,
  cw,
  difference,
  intersection,
  interiorPoint,
  offset,
  rings as flatRings,
  union,
  type PolyWithHoles,
  type Ring,
} from '../geom/clip';
import { PlanarBuilder, type OwnerGeometry } from '../geom/planar';
import { buildLevelWalls } from './walls';
import type { WallFrame } from './wallFrame';
import { wallOpeningParts } from './openings';
import { buildRoof } from './roofs';
import { buildStair } from './stairs';

export type ElementKind = 'wall' | 'opening' | 'slab' | 'roof' | 'stair' | 'room-floor';
export type SurfaceRole = 'wall' | 'wall-exterior' | 'slab' | 'roof' | 'stair' | 'frame' | 'leaf' | 'glass';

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
  warnings: string[];
}

export function buildHouse(house: House): BuiltHouse {
  const warnings: string[] = [];
  const levelIndex = new Map(house.levels.map((l, i) => [l.id, i]));
  const elements: BuiltElement[] = [];
  const frames = new Map<string, WallFrame>();
  const footprints = new Map<string, PolyWithHoles[]>();

  // --- walls and their openings ------------------------------------------------
  const wallOpenings = house.openings.filter((o): o is WallOpening => !isRoofOpening(o));
  for (const level of house.levels) {
    const walls = house.walls.filter((w) => w.level === level.id);
    if (walls.length === 0) continue;
    const ids = new Set(walls.map((w) => w.id));
    let lw;
    try {
      lw = buildLevelWalls(walls, level, wallOpenings.filter((o) => ids.has(o.wall)));
    } catch (e) {
      warnings.push(`walls of level ${level.id}: ${(e as Error).message}`);
      continue;
    }
    for (const f of lw.frames) {
      frames.set(f.wall.id, f);
      footprints.set(f.wall.id, lw.footprints.get(f.wall.id)!);
      const geo = lw.geometry.get(f.wall.id);
      if (!geo) continue;
      elements.push({
        id: f.wall.id,
        kind: 'wall',
        name: f.wall.name,
        levelIndex: levelIndex.get(level.id)!,
        parts: [{ role: f.wall.kind === 'exterior' ? 'wall-exterior' : 'wall', geometry: geo }],
        blocker: wallBlocker(f),
        bbox: bboxOf([geo]),
      });
    }
  }
  for (const o of wallOpenings) {
    const f = frames.get(o.wall);
    if (!f) continue;
    if (o.offset < -1 || o.offset + o.width > f.len + 1) warnings.push(`opening ${o.id}: runs past the end of wall ${o.wall}`);
    const parts = wallOpeningParts(f, o);
    if (!parts) continue;
    const list = partsOf(parts);
    if (list.length === 0) continue;
    elements.push({
      id: o.id,
      kind: 'opening',
      name: o.name,
      levelIndex: levelIndex.get(f.level.id)!,
      parts: list,
      host: o.wall,
      bbox: bboxOf(list.map((p) => p.geometry)),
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
      if (f.baseZ <= bottom + 1 && f.topMin >= top - 1) through.push(...flatRings(fp));
    }
    const outline = [ccw(slab.outline), ...slab.holes.map(cw)];
    const region = difference(outline, through);
    if (region.length === 0) continue;
    const b = new PlanarBuilder();
    b.addPrism(slab.id, region, bottom, top);
    const geo = b.build().get(slab.id);
    if (!geo) continue;
    elements.push({
      id: slab.id,
      kind: 'slab',
      name: slab.name,
      levelIndex: levelIndex.get(slab.level)!,
      parts: [{ role: 'slab', geometry: geo }],
      blocker: { origin: [0, 0, (top + bottom) / 2], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1], rings: outline },
      bbox: bboxOf([geo]),
    });
  }

  // --- roofs ------------------------------------------------------------------
  const roofOpenings = house.openings.filter(isRoofOpening);
  for (const roof of house.roofs) {
    const built = buildRoof(roof, roofOpenings.filter((o: RoofOpening) => o.roof === roof.id));
    const f = built.frame;
    const o = roof.outline[0];
    elements.push({
      id: roof.id,
      kind: 'roof',
      name: roof.name,
      levelIndex: house.levels.length,
      parts: [{ role: 'roof', geometry: built.geometry }],
      blocker: {
        origin: o,
        u: f.h,
        v: f.s,
        n: f.n,
        rings: [roof.outline.map((p) => [dot(sub(p, o), f.h), dot(sub(p, o), f.s)] as Vec2)],
      },
      bbox: bboxOf([built.geometry]),
    });
    for (const w of built.windows) {
      const list = partsOf(w.parts);
      elements.push({
        id: w.opening.id,
        kind: 'opening',
        name: w.opening.name,
        levelIndex: house.levels.length,
        parts: list,
        host: roof.id,
        bbox: bboxOf(list.map((p) => p.geometry)),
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
    elements.push({
      id: st.id,
      kind: 'stair',
      name: st.name,
      levelIndex: li,
      parts: [{ role: 'stair', geometry: built.geometry }],
      bbox: bboxOf([built.geometry]),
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
    const band = difference(flatRings(offset(rr, 4)), flatRings(offset(rr, -4)));
    const bandRings = flatRings(band);
    for (const [id, fp] of footprints) {
      const f = frames.get(id)!;
      const overlap = Math.min(f.topMax, ceilingZ) - Math.max(f.baseZ, floorZ);
      if (overlap >= 50) {
        if (area(intersection(flatRings(fp), bandRings)) > 100) members.add(id);
      } else if (Math.abs(f.topMax - floorZ) < 3 && area(intersection(flatRings(fp), rr)) > 10) {
        // A wall of the level below whose top shows in this room's floor (the slab
        // stops at walls that run through it): solid with the floor.
        members.add(id);
      }
    }
    for (const slab of house.slabs) {
      const sl = house.levels[levelIndex.get(slab.level)!];
      const top = sl.elevation + slab.top;
      if (Math.abs(top - floorZ) > 5) continue;
      const region = difference([ccw(slab.outline), ...slab.holes.map(cw)], []);
      if (area(intersection(flatRings(region), rr)) > 0.2 * roomArea) members.add(slab.id);
    }
    for (const st of house.stairs) {
      if (st.top < floorZ + 10 || st.bottom > ceilingZ - 10) continue;
      const treads = stairTreads.get(st.id) ?? [];
      if (treads.length && area(intersection(flatRings(union(treads)), rr)) > 100) members.add(st.id);
    }
    // Openings follow their host wall; recorded so lookups stay simple.
    for (const e of elements) if (e.kind === 'opening' && e.host && members.has(e.host)) members.add(e.id);
    }

    // Somewhere to stand: away from the walls and off any stair.
    const stairsHere: Ring[] = [];
    for (const st of house.stairs) {
      if (st.top < floorZ + 10 || st.bottom > ceilingZ - 10) continue;
      for (const t of stairTreads.get(st.id) ?? []) stairsHere.push(ccw(t));
    }
    const floorArea = stairsHere.length ? flatRings(difference(rr, flatRings(offset(stairsHere, 25)))) : rr;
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
      elements.push({ id, kind: 'room-floor', levelIndex: r.levelIndex, parts: [{ role: 'slab', geometry: geo }], bbox: bboxOf([geo]) });
      r.members.add(id);
    }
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
    levels: house.levels.map((l) => ({ id: l.id, name: l.name, elevation: l.elevation, height: l.height })),
    elements,
    rooms,
    bbox,
    groundFootprint: flatRings(union(groundRings)),
    warnings,
  };
}

function partsOf(parts: Map<string, OwnerGeometry>): BuiltPart[] {
  const out: BuiltPart[] = [];
  for (const role of ['frame', 'leaf', 'glass'] as const) {
    const g = parts.get(role);
    if (g && g.positions.length) out.push({ role, geometry: g });
  }
  return out;
}

function wallBlocker(f: WallFrame): Blocker {
  const tc = (f.tMin + f.tMax) / 2;
  const origin = f.at3(0, tc, 0);
  const u: Vec3 = [f.dir[0], f.dir[1], 0];
  const ss = [0, f.len, ...f.breaks.filter((s) => s > 0 && s < f.len)].sort((a, b) => a - b);
  const ring: Ring = [[0, f.baseZ], [f.len, f.baseZ], ...ss.reverse().map((s) => [s, f.topAt(s)] as Vec2)];
  return { origin, u, v: [0, 0, 1], n: [f.dir[1], -f.dir[0], 0], rings: [ring] };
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
