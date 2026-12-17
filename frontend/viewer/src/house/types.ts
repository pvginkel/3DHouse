/**
 * The house file, as described in docs/house-format.md. These are the raw shapes
 * as they appear in YAML; `parse.ts` validates them and fills in defaults.
 */

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export interface UnderlayPoint {
  px: Vec2;
  at: Vec2;
}

export interface Level {
  id: string;
  name: string;
  /** Absolute z of the finished floor. */
  elevation: number;
  /** Default wall height, from this floor to the next finished floor. */
  height: number;
  underlay?: { image: string; points: UnderlayPoint[] };
}

export type WallSide = 'center' | 'left' | 'right';
export type WallKind = 'exterior' | 'interior' | 'parapet';
export type WallShape = 'rectangle' | 'round';

export interface Wall {
  id: string;
  name?: string;
  level: string;
  from: Vec2;
  to: Vec2;
  thickness: number;
  side: WallSide;
  /** Bottom, relative to the level. */
  base: number;
  /** Height above `base`, when the top is flat. */
  height: number;
  /** Top edge as [distance along the wall, height above `base`] pairs. */
  top?: Vec2[];
  kind: WallKind;
  /** Round: the circle or stadium inscribed in the footprint, joined to no other wall. */
  shape: WallShape;
  note?: string;
}

export type WallOpeningType = 'window' | 'door' | 'sliding-door' | 'garage-door' | 'opening' | 'cladding';

export type OpeningShape = 'rectangle' | 'triangle' | 'sloped' | 'round';

export interface WallOpening {
  id: string;
  name?: string;
  type: WallOpeningType;
  wall: string;
  offset: number;
  width: number;
  sill: number;
  height: number;
  shape: OpeningShape;
  /** Triangle: the end with the vertical side, `height` tall. Sloped: the higher end. */
  tall?: 'from' | 'to';
  /** Sloped: the height of the lower end; the top runs straight between the two. */
  low?: number;
  /** Round: the corner radius. */
  radius?: number;
  /** Cladding: the face of the wall it is on, and how deep it reaches in from that face. */
  face?: 'left' | 'right';
  depth?: number;
  /** Cladding: how far its panels sit back from that face, less than `depth`. 0: flush. */
  inset?: number;
  panels: number;
  split?: number[];
  transom?: number;
  /** Glass leaves. Always for window and sliding-door; default false for doors. */
  glazed: boolean;
  hinge?: 'left' | 'right';
  /** Doors: the side of the wall the leaf swings into. */
  opens?: 'left' | 'right';
  note?: string;
}

export interface RoofOpening {
  id: string;
  name?: string;
  type: 'roof-window';
  roof: string;
  at: Vec2;
  width: number;
  length: number;
  panels: number;
  note?: string;
}

export type Opening = WallOpening | RoofOpening;

export type SlabKind = 'floor' | 'ceiling' | 'terrace' | 'roof';

export interface Slab {
  id: string;
  name?: string;
  level: string;
  kind: SlabKind;
  outline: Vec2[];
  holes: Vec2[][];
  /** z of the top face, relative to the level. */
  top: number;
  thickness: number;
}

export interface Roof {
  id: string;
  name?: string;
  /** Outer (top) surface, absolute z. */
  outline: Vec3[];
  thickness: number;
}

export interface Stair {
  id: string;
  name?: string;
  path: Vec2[];
  width: number;
  /** Absolute z of the floor at the foot. */
  bottom: number;
  /** Absolute z of the floor at the head. */
  top: number;
  steps: number;
  /** Open risers: each tread a board with nothing under it. Default false, a closed stair. */
  open: boolean;
}

export interface Room {
  id: string;
  name: string;
  level: string;
  outline: Vec2[];
  /** Floor, relative to the level. */
  floor: number;
  /** Ceiling height above the level's elevation. */
  ceiling: number;
  /** A terrace or the plaats: no ceiling, not a room the camera is "inside". */
  outdoor: boolean;
}

export interface ElevationUnderlay {
  id: string;
  name?: string;
  image: string;
  /** The facade line in plan, left to right as seen from outside. */
  from: Vec2;
  to: Vec2;
  /** Two pixels and where they sit: [distance along from→to, absolute z]. */
  points: UnderlayPoint[];
}

export interface House {
  name: string;
  levels: Level[];
  walls: Wall[];
  openings: Opening[];
  slabs: Slab[];
  roofs: Roof[];
  stairs: Stair[];
  rooms: Room[];
  elevationUnderlays: ElevationUnderlay[];
}

export function isRoofOpening(o: Opening): o is RoofOpening {
  return o.type === 'roof-window';
}
