/**
 * Three.js objects for a generated house: one group per element, with its surface
 * meshes and edge lines, and a solid / ghost / hidden state that picks materials.
 *
 * Switching between solid and ghost fades over FADE_MS: during the fade the element
 * gets materials of its own whose colour and opacity move from one look to the
 * other; at either end it returns to the shared materials.
 */
import * as THREE from 'three';
import type { BuiltElement, BuiltHouse, BuiltRoom, SurfaceRole } from '../build/house';
import { PlanarBuilder } from '../geom/planar';
import { union } from '../geom/clip';
import type { ElementState, Materials } from './materials';

const FADE_MS = 200;

export interface ElementView {
  built: BuiltElement;
  group: THREE.Group;
  meshes: { mesh: THREE.Mesh; role: SurfaceRole }[];
  lines: { line: THREE.LineSegments; accent: boolean }[];
  /** Target state. */
  state: ElementState | null;
  /** 0 = solid … 1 = ghost; animates towards the target. */
  mix: number;
  highlighted: boolean;
  fade?: { surfaces: Map<THREE.Mesh, THREE.MeshLambertMaterial | THREE.MeshBasicMaterial>; lines: Map<THREE.LineSegments, THREE.LineBasicMaterial> };
}

export interface RoomView {
  built: BuiltRoom;
  /** Invisible prism, floor to ceiling, for picking. Not in the scene. */
  proxy: THREE.Mesh;
}

const ACCENT_ROLES = new Set<SurfaceRole>(['frame', 'leaf', 'glass']);

export class HouseModel {
  readonly root = new THREE.Group();
  readonly elements = new Map<string, ElementView>();
  readonly rooms = new Map<string, RoomView>();
  private readonly proxyMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  private readonly fading = new Set<ElementView>();

  constructor(
    readonly built: BuiltHouse,
    private readonly materials: Materials,
  ) {
    this.root.name = 'house';
    for (const e of built.elements) {
      const group = new THREE.Group();
      group.name = e.id;
      group.userData.elementId = e.id;
      const view: ElementView = { built: e, group, meshes: [], lines: [], state: null, mix: 0, highlighted: false };
      for (const part of e.parts) {
        const g = part.geometry;
        if (g.positions.length) {
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(g.positions, 3));
          geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.normals, 3));
          geo.computeBoundingSphere();
          geo.computeBoundingBox();
          const mesh = new THREE.Mesh(geo, materials.surface(part.role, 'solid'));
          mesh.userData.elementId = e.id;
          mesh.userData.role = part.role;
          group.add(mesh);
          view.meshes.push({ mesh, role: part.role });
        }
        if (g.edges.length && part.role !== 'glass') {
          const lg = new THREE.BufferGeometry();
          lg.setAttribute('position', new THREE.Float32BufferAttribute(g.edges, 3));
          lg.computeBoundingSphere();
          const accent = ACCENT_ROLES.has(part.role);
          const line = new THREE.LineSegments(lg, materials.edge(accent, 'solid'));
          line.userData.elementId = e.id;
          group.add(line);
          view.lines.push({ line, accent });
        }
      }
      this.root.add(group);
      this.elements.set(e.id, view);
    }

    for (const r of built.rooms) {
      const b = new PlanarBuilder();
      b.addPrism(r.room.id, union(r.rings), r.floorZ, r.ceilingZ);
      const g = b.build().get(r.room.id);
      const geo = new THREE.BufferGeometry();
      if (g) geo.setAttribute('position', new THREE.Float32BufferAttribute(g.positions, 3));
      geo.computeBoundingSphere();
      const proxy = new THREE.Mesh(geo, this.proxyMaterial);
      proxy.userData.roomId = r.room.id;
      proxy.updateMatrixWorld();
      this.rooms.set(r.room.id, { built: r, proxy });
    }
  }

  /** Sets the target state; solid ↔ ghost fades unless `animate` is false. */
  setState(view: ElementView, state: ElementState, animate = true): void {
    if (view.state === state) return;
    const prev = view.state;
    view.state = state;
    view.group.visible = state !== 'hidden';
    if (state === 'hidden') {
      this.endFade(view);
      return;
    }
    const target = state === 'ghost' ? 1 : 0;
    if (!animate || prev === null || prev === 'hidden') {
      view.mix = target;
      this.endFade(view);
      this.apply(view);
      return;
    }
    if (view.mix !== target) this.fading.add(view);
  }

  setHighlight(id: string | null): void {
    for (const v of this.elements.values()) {
      const on = v.built.id === id;
      if (v.highlighted !== on) {
        v.highlighted = on;
        if (!this.fading.has(v)) this.apply(v);
      }
    }
  }

  /** Advances fades. Returns true while any element is fading. */
  update(dtMs: number): boolean {
    if (this.fading.size === 0) return false;
    const step = dtMs / FADE_MS;
    for (const v of [...this.fading]) {
      const target = v.state === 'ghost' ? 1 : 0;
      v.mix = target > v.mix ? Math.min(target, v.mix + step) : Math.max(target, v.mix - step);
      if (v.mix === target) {
        this.endFade(v);
        this.apply(v);
      } else this.applyFade(v);
    }
    return this.fading.size > 0;
  }

  /** Shared materials for a settled element. */
  private apply(view: ElementView): void {
    if (view.state === 'hidden' || view.state === null) return;
    const st: ElementState = view.mix >= 1 ? 'ghost' : 'solid';
    for (const { mesh, role } of view.meshes) {
      mesh.material = this.materials.surface(role, st, view.highlighted);
      mesh.renderOrder = st === 'ghost' ? 1 : 0;
    }
    for (const { line, accent } of view.lines) {
      line.material = this.materials.edge(accent, st, view.highlighted);
      line.renderOrder = st === 'ghost' ? 2 : 0;
    }
  }

  private applyFade(view: ElementView): void {
    if (!view.fade) {
      view.fade = { surfaces: new Map(), lines: new Map() };
      for (const { mesh, role } of view.meshes) {
        const solid = this.materials.surface(role, 'solid');
        const m =
          solid instanceof THREE.MeshLambertMaterial
            ? new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
            : new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
        this.materials.track(m);
        view.fade.surfaces.set(mesh, m);
        mesh.material = m;
        mesh.renderOrder = 1;
      }
      for (const { line } of view.lines) {
        const m = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false });
        this.materials.track(m);
        view.fade.lines.set(line, m);
        line.material = m;
        line.renderOrder = 2;
      }
    }
    const k = view.mix;
    for (const { mesh, role } of view.meshes) {
      const m = view.fade.surfaces.get(mesh)!;
      const a = this.materials.surface(role, 'solid') as THREE.MeshBasicMaterial;
      const b = this.materials.surface(role, 'ghost') as THREE.MeshBasicMaterial;
      m.color.lerpColors(a.color, b.color, k);
      const oa = a.transparent ? a.opacity : 1;
      const ob = b.visible ? b.opacity : 0;
      m.opacity = oa + (ob - oa) * k;
    }
    for (const { line, accent } of view.lines) {
      const m = view.fade.lines.get(line)!;
      const a = this.materials.edge(accent, 'solid');
      const b = this.materials.edge(accent, 'ghost');
      m.color.lerpColors(a.color, b.color, k);
      m.opacity = 1 + (b.opacity - 1) * k;
    }
  }

  private endFade(view: ElementView): void {
    this.fading.delete(view);
    if (!view.fade) return;
    for (const m of [...view.fade.surfaces.values(), ...view.fade.lines.values()]) {
      this.materials.untrack(m);
      m.dispose();
    }
    view.fade = undefined;
  }

  /** Meshes that can be clicked or zoomed onto: solid and visible, glass excluded. */
  solidMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const v of this.elements.values()) {
      if (v.state !== 'solid') continue;
      for (const { mesh, role } of v.meshes) if (role !== 'glass') out.push(mesh);
    }
    return out;
  }

  /** Meshes of every visible element, ghost included. */
  visibleMeshes(withGlass = false): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const v of this.elements.values()) {
      if (v.state === 'hidden') continue;
      for (const { mesh, role } of v.meshes) if (withGlass || role !== 'glass') out.push(mesh);
    }
    return out;
  }

  element(mesh: THREE.Object3D): ElementView | undefined {
    const id = mesh.userData.elementId as string | undefined;
    return id ? this.elements.get(id) : undefined;
  }

  dispose(): void {
    for (const v of this.elements.values()) {
      this.endFade(v);
      for (const { mesh } of v.meshes) mesh.geometry.dispose();
      for (const { line } of v.lines) line.geometry.dispose();
    }
    for (const r of this.rooms.values()) r.proxy.geometry.dispose();
    this.proxyMaterial.dispose();
    this.root.removeFromParent();
  }
}
