/**
 * Underlays: the scanned drawings placed to scale in the model, for checking it.
 *  - Floor plans lie just above their level's floor (level.underlay).
 *  - Elevations stand just in front of their facade (house.elevationUnderlays).
 * Both are calibrated by two pixel ↔ position pairs: a similarity transform with
 * no mirroring (docs/house-format.md). Image paths are relative to model/ and are
 * turned into URLs by the host page (ViewerOptions.assetUrl).
 */
import * as THREE from 'three';
import type { House, UnderlayPoint, Vec2 } from '../house/types';
import type { ViewerCtx } from './context';

export type AssetUrl = (path: string) => string | null;

interface Placed {
  mesh: THREE.Mesh;
  kind: 'floor' | 'elevation';
  levelIndex: number;
}

/** Maps image pixels (u right, v down) to a 2D frame (x right, y up). */
function similarity(points: UnderlayPoint[]): (u: number, v: number) => Vec2 {
  // In complex numbers: q = a·p + b with p = u − i·v.
  const [p1, p2] = points.map((p) => [p.px[0], -p.px[1]] as Vec2);
  const [q1, q2] = points.map((p) => p.at);
  const dp: Vec2 = [p2[0] - p1[0], p2[1] - p1[1]];
  const dq: Vec2 = [q2[0] - q1[0], q2[1] - q1[1]];
  const den = dp[0] * dp[0] + dp[1] * dp[1] || 1;
  const a: Vec2 = [(dq[0] * dp[0] + dq[1] * dp[1]) / den, (dq[1] * dp[0] - dq[0] * dp[1]) / den];
  const b: Vec2 = [q1[0] - (a[0] * p1[0] - a[1] * p1[1]), q1[1] - (a[0] * p1[1] + a[1] * p1[0])];
  return (u, v) => {
    const pu = u;
    const pv = -v;
    return [a[0] * pu - a[1] * pv + b[0], a[0] * pv + a[1] * pu + b[1]];
  };
}

export class Underlays {
  floorOn = false;
  elevationOn = false;
  floorOpacity = 0.65;
  elevationOpacity = 0.65;
  private readonly group = new THREE.Group();
  private placed: Placed[] = [];
  private readonly textures = new Map<string, Promise<THREE.Texture>>();
  private generation = 0;
  private levelCut: number | null = null;

  constructor(
    private readonly ctx: ViewerCtx,
    private readonly assetUrl: AssetUrl | undefined,
  ) {
    this.group.name = 'underlays';
    ctx.scene.add(this.group);
  }

  /** Whether the house has any floor plan or elevation underlay. */
  available(house: House): { floor: boolean; elevation: boolean } {
    return { floor: house.levels.some((l) => l.underlay), elevation: house.elevationUnderlays.length > 0 };
  }

  rebuild(house: House): void {
    const gen = ++this.generation;
    this.clearMeshes();
    if (!this.assetUrl) return;
    house.levels.forEach((level, li) => {
      const u = level.underlay;
      if (!u) return;
      const map = similarity(u.points);
      this.load(u.image).then((tex) => {
        if (gen !== this.generation) return;
        const { width: W, height: H } = tex.image as { width: number; height: number };
        const z = level.elevation + 1.5;
        const corners = [map(0, H), map(W, H), map(W, 0), map(0, 0)].map(([x, y]) => new THREE.Vector3(x, y, z));
        this.add(corners, tex, 'floor', li);
      });
    });
    for (const e of house.elevationUnderlays) {
      const map = similarity(e.points);
      const dx = e.to[0] - e.from[0];
      const dy = e.to[1] - e.from[1];
      const l = Math.hypot(dx, dy) || 1;
      const d: Vec2 = [dx / l, dy / l];
      // Outward: d × z, the side someone looking at the facade stands on.
      const out: Vec2 = [d[1], -d[0]];
      const lift = (along: number, z: number) =>
        new THREE.Vector3(e.from[0] + d[0] * along + out[0] * 4, e.from[1] + d[1] * along + out[1] * 4, z);
      this.load(e.image).then((tex) => {
        if (gen !== this.generation) return;
        const { width: W, height: H } = tex.image as { width: number; height: number };
        const corners = [map(0, H), map(W, H), map(W, 0), map(0, 0)].map(([s, z]) => lift(s, z));
        this.add(corners, tex, 'elevation', -1);
      });
    }
  }

  setFloor(on: boolean, opacity?: number): void {
    this.floorOn = on;
    if (opacity !== undefined) this.floorOpacity = opacity;
    this.refresh();
  }

  setElevation(on: boolean, opacity?: number): void {
    this.elevationOn = on;
    if (opacity !== undefined) this.elevationOpacity = opacity;
    this.refresh();
  }

  setLevelCut(cut: number | null): void {
    this.levelCut = cut;
    this.refresh();
  }

  private refresh(): void {
    for (const p of this.placed) {
      const m = p.mesh.material as THREE.MeshBasicMaterial;
      if (p.kind === 'floor') {
        p.mesh.visible = this.floorOn && (this.levelCut === null || p.levelIndex <= this.levelCut);
        m.opacity = this.floorOpacity;
      } else {
        p.mesh.visible = this.elevationOn;
        m.opacity = this.elevationOpacity;
      }
    }
    this.ctx.invalidate();
  }

  private add(c: THREE.Vector3[], tex: THREE.Texture, kind: Placed['kind'], levelIndex: number): void {
    const geo = new THREE.BufferGeometry().setFromPoints(c);
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 3;
    this.group.add(mesh);
    this.placed.push({ mesh, kind, levelIndex });
    this.refresh();
  }

  private load(path: string): Promise<THREE.Texture> {
    const url = this.assetUrl?.(path);
    if (!url) return new Promise(() => {});
    let p = this.textures.get(url);
    if (!p) {
      p = new THREE.TextureLoader().loadAsync(url).then((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 4;
        return t;
      });
      p.catch(() => this.textures.delete(url!));
      this.textures.set(url, p);
    }
    return p;
  }

  private clearMeshes(): void {
    for (const p of this.placed) {
      p.mesh.geometry.dispose();
      (p.mesh.material as THREE.Material).dispose();
      p.mesh.removeFromParent();
    }
    this.placed = [];
  }

  /** Resolves once every underlay image that is set up has loaded (screenshots). */
  async ready(house: House): Promise<void> {
    const paths = [...house.levels.flatMap((l) => (l.underlay ? [l.underlay.image] : [])), ...house.elevationUnderlays.map((e) => e.image)];
    await Promise.all(paths.map((p) => this.load(p).catch(() => undefined)));
    await new Promise((r) => setTimeout(r, 0));
  }

  dispose(): void {
    this.clearMeshes();
    this.group.removeFromParent();
    for (const p of this.textures.values()) p.then((t) => t.dispose()).catch(() => undefined);
  }
}
