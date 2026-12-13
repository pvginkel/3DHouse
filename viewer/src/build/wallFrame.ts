import type { Level, Vec2, Vec3, Wall } from '../house/types';

/**
 * A wall in its own frame: `s` runs along from→to, `t` across it (positive to the
 * left when walking from→to), z is absolute.
 */
export interface WallFrame {
  wall: Wall;
  level: Level;
  a: Vec2;
  b: Vec2;
  dir: Vec2;
  /** Left normal. */
  nrm: Vec2;
  len: number;
  /** The body spans t ∈ [tMin, tMax]. */
  tMin: number;
  tMax: number;
  baseZ: number;
  topMin: number;
  topMax: number;
  /** Distances along the wall where the top bends. */
  breaks: number[];
  /** Absolute z of the top at distance s along the wall (clamped to the ends). */
  topAt(s: number): number;
  /** Distance along the wall of a plan point. */
  along(p: Vec2): number;
  /** Offset across the wall of a plan point. */
  across(p: Vec2): number;
  /** Plan point at (s, t). */
  at(s: number, t: number): Vec2;
  /** 3D point at (s, t, z). */
  at3(s: number, t: number, z: number): Vec3;
}

export function wallFrame(wall: Wall, level: Level): WallFrame {
  const a = wall.from;
  const b = wall.to;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  const dir: Vec2 = [dx / len, dy / len];
  const nrm: Vec2 = [-dir[1], dir[0]];
  const th = wall.thickness;
  // `side` names the face that from→to runs along; the body lies on the other side.
  const [tMin, tMax] = wall.side === 'left' ? [-th, 0] : wall.side === 'right' ? [0, th] : [-th / 2, th / 2];
  const baseZ = level.elevation + wall.base;
  // `height` and the heights in `top` are measured from the wall's base
  // (docs/house-format.md, walls): the wall spans base … base + height.
  const profile: Vec2[] = wall.top ? wall.top.map(([s, h]) => [s, baseZ + h]) : [[0, baseZ + wall.height]];
  const topAt = (s: number): number => {
    if (profile.length === 1 || s <= profile[0][0]) return profile[0][1];
    for (let i = 1; i < profile.length; i++) {
      const [s1, z1] = profile[i];
      if (s <= s1) {
        const [s0, z0] = profile[i - 1];
        return s1 - s0 < 1e-9 ? z1 : z0 + ((z1 - z0) * (s - s0)) / (s1 - s0);
      }
    }
    return profile[profile.length - 1][1];
  };
  const samples = [0, len, ...profile.map((p) => p[0]).filter((s) => s > 0 && s < len)];
  const tops = samples.map(topAt);
  return {
    wall,
    level,
    a,
    b,
    dir,
    nrm,
    len,
    tMin,
    tMax,
    baseZ,
    topMin: Math.min(...tops),
    topMax: Math.max(...tops),
    breaks: profile.length > 1 ? profile.map((p) => p[0]) : [],
    topAt,
    along: (p) => (p[0] - a[0]) * dir[0] + (p[1] - a[1]) * dir[1],
    across: (p) => (p[0] - a[0]) * nrm[0] + (p[1] - a[1]) * nrm[1],
    at: (s, t) => [a[0] + dir[0] * s + nrm[0] * t, a[1] + dir[1] * s + nrm[1] * t],
    at3: (s, t, z) => [a[0] + dir[0] * s + nrm[0] * t, a[1] + dir[1] * s + nrm[1] * t, z],
  };
}
