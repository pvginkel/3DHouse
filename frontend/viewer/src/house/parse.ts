import { parse as parseYaml } from 'yaml';
import type {
  OpeningShape,
  House,
  Level,
  Opening,
  Roof,
  Room,
  Slab,
  Stair,
  Vec2,
  Vec3,
  Wall,
  WallOpeningType,
} from './types';

/**
 * Parses and validates house.yaml. Problems in single elements become warnings and
 * the element is skipped, so a half-written file (the model is edited live) still
 * shows everything else. Only a YAML syntax error or a missing `levels` throws.
 */
export interface ParseResult {
  house: House;
  warnings: string[];
}

export class HouseParseError extends Error {}

type Obj = Record<string, unknown>;

export function parseHouse(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (e) {
    throw new HouseParseError(`house.yaml: ${(e as Error).message}`);
  }
  if (!isObj(raw)) throw new HouseParseError('house.yaml: the top level is not a mapping');

  const warnings: string[] = [];
  const list = (key: string): Obj[] => {
    const v = raw[key];
    if (v == null) return [];
    if (!Array.isArray(v)) {
      warnings.push(`${key}: not a list`);
      return [];
    }
    return v.filter((item, i) => {
      if (isObj(item)) return true;
      warnings.push(`${key}[${i}]: not a mapping`);
      return false;
    }) as Obj[];
  };

  const levels: Level[] = [];
  for (const o of list('levels')) {
    tryElement(warnings, 'level', o, () => {
      levels.push({
        id: str(o, 'id'),
        name: optStr(o, 'name') ?? str(o, 'id'),
        elevation: num(o, 'elevation'),
        height: num(o, 'height'),
        underlay: isObj(o.underlay) ? (o.underlay as unknown as Level['underlay']) : undefined,
      });
    });
  }
  if (levels.length === 0) throw new HouseParseError('house.yaml: no levels');
  levels.sort((a, b) => a.elevation - b.elevation);
  const levelById = new Map(levels.map((l) => [l.id, l]));
  const needLevel = (id: string) => {
    if (!levelById.has(id)) throw new Error(`unknown level '${id}'`);
    return levelById.get(id)!;
  };

  const walls: Wall[] = [];
  for (const o of list('walls')) {
    tryElement(warnings, 'wall', o, () => {
      const level = needLevel(str(o, 'level'));
      const from = vec2(o, 'from');
      const to = vec2(o, 'to');
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 0.5) throw new Error('zero length');
      const side = optStr(o, 'side') ?? 'center';
      if (side !== 'center' && side !== 'left' && side !== 'right') throw new Error(`bad side '${side}'`);
      const kind = optStr(o, 'kind') ?? 'interior';
      if (kind !== 'exterior' && kind !== 'interior' && kind !== 'parapet') throw new Error(`bad kind '${kind}'`);
      const top = o.top == null ? undefined : vec2List(o.top, 'top');
      if (top && top.length < 2) throw new Error('top needs at least two points');
      const shape = optStr(o, 'shape') ?? 'rectangle';
      if (shape !== 'rectangle' && shape !== 'round') throw new Error(`unknown shape '${shape}'`);
      walls.push({
        id: str(o, 'id'),
        name: optStr(o, 'name'),
        level: level.id,
        from,
        to,
        thickness: positive(num(o, 'thickness'), 'thickness'),
        side,
        base: optNum(o, 'base') ?? 0,
        height: optNum(o, 'height') ?? level.height,
        top: top ? [...top].sort((a, b) => a[0] - b[0]) : undefined,
        kind,
        shape,
        note: optStr(o, 'note'),
      });
    });
  }
  const wallIds = new Set(walls.map((w) => w.id));

  const roofs: Roof[] = [];
  for (const o of list('roofs')) {
    tryElement(warnings, 'roof', o, () => {
      const outline = vec3List(o.outline, 'outline');
      if (outline.length < 3) throw new Error('outline needs at least three points');
      roofs.push({
        id: str(o, 'id'),
        name: optStr(o, 'name'),
        outline,
        thickness: positive(num(o, 'thickness'), 'thickness'),
      });
    });
  }
  const roofIds = new Set(roofs.map((r) => r.id));

  const openingTypes: WallOpeningType[] = ['window', 'door', 'sliding-door', 'garage-door', 'opening', 'cladding'];
  const openingShapes: OpeningShape[] = ['rectangle', 'triangle', 'sloped', 'round'];
  const openings: Opening[] = [];
  for (const o of list('openings')) {
    tryElement(warnings, 'opening', o, () => {
      const type = str(o, 'type');
      if (type === 'roof-window') {
        const roof = str(o, 'roof');
        if (!roofIds.has(roof)) throw new Error(`unknown roof '${roof}'`);
        openings.push({
          id: str(o, 'id'),
          name: optStr(o, 'name'),
          type,
          roof,
          at: vec2(o, 'at'),
          width: positive(num(o, 'width'), 'width'),
          length: positive(num(o, 'length'), 'length'),
          panels: Math.max(1, Math.round(optNum(o, 'panels') ?? 1)),
          note: optStr(o, 'note'),
        });
        return;
      }
      if (!openingTypes.includes(type as WallOpeningType)) throw new Error(`unknown type '${type}'`);
      const wall = str(o, 'wall');
      if (!wallIds.has(wall)) throw new Error(`unknown wall '${wall}'`);
      const width = positive(num(o, 'width'), 'width');
      const panels = Math.max(1, Math.round(optNum(o, 'panels') ?? 1));
      let split: number[] | undefined;
      if (o.split != null) {
        if (!Array.isArray(o.split) || o.split.some((v) => typeof v !== 'number')) throw new Error('split is not a list of numbers');
        split = o.split as number[];
        const sum = split.reduce((a, b) => a + b, 0);
        if (Math.abs(sum - width) > 1) warnings.push(`opening ${o.id}: split sums to ${sum}, width is ${width}; scaled to fit`);
      }
      const shape = optStr(o, 'shape') ?? 'rectangle';
      if (!openingShapes.includes(shape as OpeningShape)) throw new Error(`unknown shape '${shape}'`);
      const tall = optStr(o, 'tall');
      const hasTall = shape === 'triangle' || shape === 'sloped';
      if (hasTall && tall !== 'from' && tall !== 'to') throw new Error(`${shape} needs tall: from | to, got '${tall}'`);
      const height = positive(num(o, 'height'), 'height');
      let low: number | undefined;
      if (shape === 'sloped') {
        low = positive(num(o, 'low'), 'low');
        if (low >= height) throw new Error(`sloped: low ${low} is not below height ${height}`);
      }
      let radius: number | undefined;
      if (shape === 'round') {
        radius = positive(num(o, 'radius'), 'radius');
        const max = Math.min(width, height) / 2;
        if (radius > max) {
          warnings.push(`opening ${o.id}: radius ${radius} exceeds half the shorter side; clamped to ${max}`);
          radius = max;
        }
      }
      let face: 'left' | 'right' | undefined;
      let depth: number | undefined;
      let inset: number | undefined;
      if (type === 'cladding') {
        if (shape !== 'rectangle') throw new Error(`cladding is a rectangle, got shape '${shape}'`);
        face = optStr(o, 'face') as 'left' | 'right' | undefined;
        if (face !== 'left' && face !== 'right') throw new Error(`cladding needs face: left | right, got '${face}'`);
        depth = positive(num(o, 'depth'), 'depth');
        inset = optNum(o, 'inset') ?? 0;
        if (inset < 0 || inset >= depth) throw new Error(`cladding inset must be at least 0 and less than depth ${depth}, got ${inset}`);
      }
      openings.push({
        id: str(o, 'id'),
        name: optStr(o, 'name'),
        type: type as WallOpeningType,
        wall,
        offset: num(o, 'offset'),
        width,
        sill: optNum(o, 'sill') ?? 0,
        height,
        shape: shape as OpeningShape,
        tall: hasTall ? (tall as 'from' | 'to') : undefined,
        low,
        radius,
        face,
        depth,
        inset,
        panels: split ? split.length : panels,
        split,
        transom: optNum(o, 'transom'),
        glazed: type === 'window' || type === 'sliding-door' ? true : o.glazed === true,
        hinge: optStr(o, 'hinge') as 'left' | 'right' | undefined,
        opens: optStr(o, 'opens') as 'left' | 'right' | undefined,
        note: optStr(o, 'note'),
      });
    });
  }

  const slabs: Slab[] = [];
  for (const o of list('slabs')) {
    tryElement(warnings, 'slab', o, () => {
      const level = needLevel(str(o, 'level'));
      const outline = vec2List(o.outline, 'outline');
      if (outline.length < 3) throw new Error('outline needs at least three points');
      const holes = o.holes == null ? [] : listOf(o.holes, 'holes').map((h, i) => vec2List(h, `holes[${i}]`));
      slabs.push({
        id: str(o, 'id'),
        name: optStr(o, 'name'),
        level: level.id,
        kind: (optStr(o, 'kind') ?? 'floor') as Slab['kind'],
        outline,
        holes,
        top: optNum(o, 'top') ?? 0,
        thickness: positive(num(o, 'thickness'), 'thickness'),
      });
    });
  }

  const stairs: Stair[] = [];
  for (const o of list('stairs')) {
    tryElement(warnings, 'stair', o, () => {
      const path = vec2List(o.path, 'path');
      if (path.length < 2) throw new Error('path needs at least two points');
      const bottom = num(o, 'bottom');
      const top = num(o, 'top');
      if (top <= bottom) throw new Error('top is not above bottom');
      stairs.push({
        id: str(o, 'id'),
        name: optStr(o, 'name'),
        path,
        width: positive(num(o, 'width'), 'width'),
        bottom,
        top,
        steps: Math.max(1, Math.round(num(o, 'steps'))),
        open: o.open === true,
      });
    });
  }

  const rooms: Room[] = [];
  for (const o of list('rooms')) {
    tryElement(warnings, 'room', o, () => {
      const level = needLevel(str(o, 'level'));
      const outline = vec2List(o.outline, 'outline');
      if (outline.length < 3) throw new Error('outline needs at least three points');
      rooms.push({
        id: str(o, 'id'),
        name: optStr(o, 'name') ?? str(o, 'id'),
        level: level.id,
        outline,
        floor: optNum(o, 'floor') ?? 0,
        ceiling: optNum(o, 'ceiling') ?? level.height,
        outdoor: o.outdoor === true,
      });
    });
  }

  const elevationUnderlays: House['elevationUnderlays'] = [];
  for (const o of list('elevationUnderlays')) {
    tryElement(warnings, 'elevation underlay', o, () => {
      elevationUnderlays.push({
        id: str(o, 'id'),
        name: optStr(o, 'name'),
        image: str(o, 'image'),
        from: vec2(o, 'from'),
        to: vec2(o, 'to'),
        points: underlayPoints(o.points),
      });
    });
  }
  for (const l of levels) {
    if (!l.underlay) continue;
    try {
      const u = l.underlay as unknown as Obj;
      l.underlay = { image: str(u, 'image'), points: underlayPoints(u.points) };
    } catch (e) {
      warnings.push(`level ${l.id} underlay: ${(e as Error).message} — skipped`);
      l.underlay = undefined;
    }
  }

  const ids = new Map<string, number>();
  for (const e of [...levels, ...walls, ...openings, ...slabs, ...roofs, ...stairs, ...rooms]) {
    ids.set(e.id, (ids.get(e.id) ?? 0) + 1);
  }
  for (const [id, n] of ids) if (n > 1) warnings.push(`id '${id}' is used ${n} times`);

  return {
    house: {
      name: typeof raw.name === 'string' ? raw.name : 'House',
      levels,
      walls,
      openings,
      slabs,
      roofs,
      stairs,
      rooms,
      elevationUnderlays,
    },
    warnings,
  };
}

function underlayPoints(v: unknown): { px: Vec2; at: Vec2 }[] {
  const pts = listOf(v, 'points');
  if (pts.length !== 2) throw new Error('points needs exactly two entries');
  return pts.map((p, i) => {
    if (!isObj(p)) throw new Error(`points[${i}] is not a mapping`);
    return { px: toVec2(p.px, `points[${i}].px`), at: toVec2(p.at, `points[${i}].at`) };
  });
}

function tryElement(warnings: string[], what: string, o: Obj, fn: () => void) {
  try {
    fn();
  } catch (e) {
    const id = typeof o.id === 'string' ? o.id : '(no id)';
    warnings.push(`${what} ${id}: ${(e as Error).message} — skipped`);
  }
}

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(o: Obj, key: string): string {
  const v = o[key];
  if (typeof v === 'string' && v.length > 0) return v;
  if (typeof v === 'number') return String(v);
  throw new Error(`missing '${key}'`);
}

function optStr(o: Obj, key: string): string | undefined {
  const v = o[key];
  if (v == null) return undefined;
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return String(v);
  throw new Error(`'${key}' is not text`);
}

function num(o: Obj, key: string): number {
  const v = o[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  throw new Error(`missing or non-numeric '${key}'`);
}

function optNum(o: Obj, key: string): number | undefined {
  const v = o[key];
  if (v == null) return undefined;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  throw new Error(`'${key}' is not a number`);
}

function positive(v: number, key: string): number {
  if (v <= 0) throw new Error(`'${key}' must be positive`);
  return v;
}

function listOf(v: unknown, key: string): unknown[] {
  if (!Array.isArray(v)) throw new Error(`'${key}' is not a list`);
  return v;
}

function vec2(o: Obj, key: string): Vec2 {
  return toVec2(o[key], key);
}

function toVec2(v: unknown, key: string): Vec2 {
  if (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    return [v[0], v[1]];
  }
  throw new Error(`'${key}' is not an [x, y] pair`);
}

function vec2List(v: unknown, key: string): Vec2[] {
  return listOf(v, key).map((p, i) => toVec2(p, `${key}[${i}]`));
}

function vec3List(v: unknown, key: string): Vec3[] {
  return listOf(v, key).map((p, i) => {
    if (Array.isArray(p) && p.length === 3 && p.every((n) => typeof n === 'number' && Number.isFinite(n))) {
      return [p[0], p[1], p[2]] as Vec3;
    }
    throw new Error(`'${key}[${i}]' is not an [x, y, z] triple`);
  });
}
