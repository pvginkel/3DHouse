/**
 * The look of the viewer: a calm, drawing-like palette, the solid materials of the
 * current room, and the one shared ghost material for everything else.
 *
 * Ghost surfaces all use the same colour and alpha with depthWrite off and front
 * faces only, so each element the eye passes through darkens the view by the same
 * step whatever the drawing order: no sorting flicker.
 *
 * Every house material shares one set of clipping planes, used by the level
 * cut-away to section the walls of the chosen level.
 */
import * as THREE from 'three';
import type { SurfaceRole } from '../build/house';

export const palette = {
  background: 0xf2f1ed,
  ground: 0xe6e4de,
  wall: 0xf8f7f3,
  wallExterior: 0xeee7dc,
  slab: 0xe3ded5,
  roof: 0xb9a594,
  stair: 0xd8c7ab,
  edge: 0x23272e,
  ghost: 0x6a7686,
  ghostEdge: 0x23272e,
  accent: 0x2b7bb0,
  accentDark: 0x14435f,
  leaf: 0x3f78a0,
  /** Cladding panels where a wall's outer leaf is left out (Trespa). */
  cladding: 0x8a9499,
  glass: 0xbfe0ef,
  /** Cut faces of the level cut-away. */
  section: 0x5a5f67,
  /** Dimensions, ruler and the walk marker. */
  measure: 0xc4501a,
};

export type ElementState = 'solid' | 'ghost' | 'hidden';

const ROLES: SurfaceRole[] = ['wall', 'wall-exterior', 'slab', 'roof', 'stair', 'frame', 'leaf', 'glass', 'cladding'];

export class Materials {
  readonly solid: Record<SurfaceRole, THREE.Material>;
  readonly ghost: Record<SurfaceRole, THREE.Material>;
  readonly highlightSolid: Record<SurfaceRole, THREE.Material>;
  readonly highlightGhost: Record<SurfaceRole, THREE.Material>;
  readonly solidEdge: THREE.LineBasicMaterial;
  readonly ghostEdge: THREE.LineBasicMaterial;
  readonly solidAccentEdge: THREE.LineBasicMaterial;
  readonly ghostAccentEdge: THREE.LineBasicMaterial;
  readonly highlightEdge: THREE.LineBasicMaterial;
  readonly section: THREE.MeshBasicMaterial;
  readonly sectionEdge: THREE.LineBasicMaterial;

  private ghostSurface: THREE.MeshBasicMaterial;
  private ghostFrame: THREE.MeshBasicMaterial;
  private ghostLeaf: THREE.MeshBasicMaterial;
  private ghostGlass: THREE.MeshBasicMaterial;
  private clip: THREE.Plane[] | null = null;
  private readonly clipped = new Set<THREE.Material>();

  constructor() {
    const lit = (color: number) =>
      new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const glass = () =>
      new THREE.MeshBasicMaterial({ color: palette.glass, transparent: true, opacity: 0.4, depthWrite: false, side: THREE.DoubleSide });
    const solidColor: Record<SurfaceRole, number> = {
      wall: palette.wall,
      'wall-exterior': palette.wallExterior,
      slab: palette.slab,
      roof: palette.roof,
      stair: palette.stair,
      frame: palette.accent,
      leaf: palette.leaf,
      glass: palette.glass,
      cladding: palette.cladding,
    };
    this.solid = {} as Record<SurfaceRole, THREE.Material>;
    this.highlightSolid = {} as Record<SurfaceRole, THREE.Material>;
    for (const r of ROLES) {
      this.solid[r] = r === 'glass' ? glass() : lit(solidColor[r]);
      const h = r === 'glass' ? glass() : lit(solidColor[r]);
      if (h instanceof THREE.MeshLambertMaterial) {
        h.emissive.setHex(palette.accent);
        h.emissiveIntensity = 0.1;
      } else (h as THREE.MeshBasicMaterial).color.setHex(0x9fd0ea);
      this.highlightSolid[r] = h;
    }

    const ghost = (color: number) =>
      new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.FrontSide });
    this.ghostSurface = ghost(palette.ghost);
    this.ghostFrame = ghost(palette.accent);
    this.ghostLeaf = ghost(palette.leaf);
    this.ghostGlass = new THREE.MeshBasicMaterial({
      color: palette.glass,
      transparent: true,
      opacity: 0.15,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ghost = {
      wall: this.ghostSurface,
      'wall-exterior': this.ghostSurface,
      slab: this.ghostSurface,
      roof: this.ghostSurface,
      stair: this.ghostSurface,
      frame: this.ghostFrame,
      leaf: this.ghostLeaf,
      glass: this.ghostGlass,
      cladding: this.ghostSurface,
    };
    const ghostHi = ghost(palette.accent);
    ghostHi.opacity = 0.28;
    this.highlightGhost = {} as Record<SurfaceRole, THREE.Material>;
    for (const r of ROLES) this.highlightGhost[r] = ghostHi;

    this.solidEdge = new THREE.LineBasicMaterial({ color: palette.edge });
    this.solidAccentEdge = new THREE.LineBasicMaterial({ color: palette.accentDark });
    this.ghostEdge = new THREE.LineBasicMaterial({ color: palette.ghostEdge, transparent: true, depthWrite: false });
    this.ghostAccentEdge = new THREE.LineBasicMaterial({ color: palette.accent, transparent: true, depthWrite: false });
    this.highlightEdge = new THREE.LineBasicMaterial({ color: palette.accent });
    this.section = new THREE.MeshBasicMaterial({ color: palette.section, side: THREE.DoubleSide });
    this.sectionEdge = new THREE.LineBasicMaterial({ color: palette.edge });
    for (const m of this.all()) this.clipped.add(m);
    this.clipped.delete(this.section);
    this.clipped.delete(this.sectionEdge);
    this.setGhostStrength(0.3);
  }

  /** 0 = edges only, 1 = almost solid. */
  setGhostStrength(s: number): void {
    const k = Math.max(0, Math.min(1, s));
    this.ghostSurface.opacity = 0.75 * Math.pow(k, 1.4);
    this.ghostSurface.visible = this.ghostSurface.opacity > 0.002;
    this.ghostFrame.opacity = 0.25 + 0.5 * k;
    this.ghostLeaf.opacity = 0.15 + 0.45 * k;
    this.ghostEdge.opacity = 0.5 - 0.2 * k;
    this.ghostAccentEdge.opacity = 0.75;
  }

  /** Clipping planes for every house material (null: none). */
  setClip(planes: THREE.Plane[] | null): void {
    this.clip = planes;
    for (const m of this.clipped) {
      m.clippingPlanes = planes;
      m.needsUpdate = true;
    }
  }

  clipPlanes(): THREE.Plane[] | null {
    return this.clip;
  }

  /** Registers a material made elsewhere (fades) to follow the clipping planes. */
  track(m: THREE.Material): void {
    m.clippingPlanes = this.clip;
    this.clipped.add(m);
  }

  untrack(m: THREE.Material): void {
    this.clipped.delete(m);
  }

  surface(role: SurfaceRole, state: ElementState, highlight = false): THREE.Material {
    if (highlight) return state === 'ghost' ? this.highlightGhost[role] : this.highlightSolid[role];
    return state === 'ghost' ? this.ghost[role] : this.solid[role];
  }

  edge(accent: boolean, state: ElementState, highlight = false): THREE.LineBasicMaterial {
    if (highlight) return this.highlightEdge;
    if (state === 'ghost') return accent ? this.ghostAccentEdge : this.ghostEdge;
    return accent ? this.solidAccentEdge : this.solidEdge;
  }

  private all(): Set<THREE.Material> {
    return new Set<THREE.Material>([
      ...Object.values(this.solid),
      ...Object.values(this.ghost),
      ...Object.values(this.highlightSolid),
      ...Object.values(this.highlightGhost),
      this.solidEdge,
      this.ghostEdge,
      this.solidAccentEdge,
      this.ghostAccentEdge,
      this.highlightEdge,
      this.section,
      this.sectionEdge,
    ]);
  }

  dispose(): void {
    for (const m of this.all()) m.dispose();
  }
}
