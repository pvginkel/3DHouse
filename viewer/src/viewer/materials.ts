/**
 * The look of the viewer: a calm, drawing-like palette, the solid materials of the
 * current room, and the one shared ghost material for everything else.
 *
 * Ghost surfaces all use the same colour and alpha with depthWrite off and front
 * faces only, so each element the eye passes through darkens the view by the same
 * step whatever the drawing order: no sorting flicker.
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
  leaf: 0x8db8d3,
  glass: 0xbfe0ef,
};

export type ElementState = 'solid' | 'ghost' | 'hidden';

export class Materials {
  readonly solid: Record<SurfaceRole, THREE.Material>;
  readonly ghost: Record<SurfaceRole, THREE.Material>;
  readonly solidEdge: THREE.LineBasicMaterial;
  readonly ghostEdge: THREE.LineBasicMaterial;
  readonly solidAccentEdge: THREE.LineBasicMaterial;
  readonly ghostAccentEdge: THREE.LineBasicMaterial;

  private ghostSurface: THREE.MeshBasicMaterial;
  private ghostFrame: THREE.MeshBasicMaterial;
  private ghostLeaf: THREE.MeshBasicMaterial;
  private ghostGlass: THREE.MeshBasicMaterial;

  constructor() {
    const lit = (color: number) =>
      new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const glass = new THREE.MeshBasicMaterial({
      color: palette.glass,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.solid = {
      wall: lit(palette.wall),
      'wall-exterior': lit(palette.wallExterior),
      slab: lit(palette.slab),
      roof: lit(palette.roof),
      stair: lit(palette.stair),
      frame: lit(palette.accent),
      leaf: lit(palette.leaf),
      glass,
    };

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
    };

    this.solidEdge = new THREE.LineBasicMaterial({ color: palette.edge });
    this.solidAccentEdge = new THREE.LineBasicMaterial({ color: 0x14435f });
    this.ghostEdge = new THREE.LineBasicMaterial({ color: palette.ghostEdge, transparent: true, depthWrite: false });
    this.ghostAccentEdge = new THREE.LineBasicMaterial({ color: palette.accent, transparent: true, depthWrite: false });
    this.setGhostStrength(0.35);
  }

  /** 0 = edges only, 1 = almost solid. */
  setGhostStrength(s: number): void {
    const k = Math.max(0, Math.min(1, s));
    this.ghostSurface.opacity = 0.75 * Math.pow(k, 1.4);
    this.ghostSurface.visible = this.ghostSurface.opacity > 0.002;
    this.ghostFrame.opacity = 0.25 + 0.5 * k;
    this.ghostLeaf.opacity = 0.1 + 0.4 * k;
    this.ghostEdge.opacity = 0.5 - 0.2 * k;
    this.ghostAccentEdge.opacity = 0.75;
  }

  surface(role: SurfaceRole, state: ElementState): THREE.Material {
    return state === 'ghost' ? this.ghost[role] : this.solid[role];
  }

  edge(accent: boolean, state: ElementState): THREE.LineBasicMaterial {
    if (state === 'ghost') return accent ? this.ghostAccentEdge : this.ghostEdge;
    return accent ? this.solidAccentEdge : this.solidEdge;
  }

  dispose(): void {
    const all = new Set<THREE.Material>([
      ...Object.values(this.solid),
      ...Object.values(this.ghost),
      this.solidEdge,
      this.ghostEdge,
      this.solidAccentEdge,
      this.ghostAccentEdge,
    ]);
    for (const m of all) m.dispose();
  }
}
