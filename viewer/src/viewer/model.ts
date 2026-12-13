/**
 * Three.js objects for a generated house: one group per element, with its surface
 * meshes and edge lines, and a solid / ghost / hidden state that picks materials.
 */
import * as THREE from 'three';
import type { BuiltElement, BuiltHouse, BuiltRoom, SurfaceRole } from '../build/house';
import { PlanarBuilder } from '../geom/planar';
import { union } from '../geom/clip';
import type { ElementState, Materials } from './materials';

export interface ElementView {
  built: BuiltElement;
  group: THREE.Group;
  meshes: { mesh: THREE.Mesh; role: SurfaceRole }[];
  lines: { line: THREE.LineSegments; accent: boolean }[];
  state: ElementState | null;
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

  constructor(
    readonly built: BuiltHouse,
    private readonly materials: Materials,
  ) {
    this.root.name = 'house';
    for (const e of built.elements) {
      const group = new THREE.Group();
      group.name = e.id;
      group.userData.elementId = e.id;
      const view: ElementView = { built: e, group, meshes: [], lines: [], state: null };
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

  setState(view: ElementView, state: ElementState): boolean {
    if (view.state === state) return false;
    view.state = state;
    view.group.visible = state !== 'hidden';
    if (state === 'hidden') return true;
    for (const { mesh, role } of view.meshes) {
      mesh.material = this.materials.surface(role, state);
      // Ghost surfaces are drawn after everything solid.
      mesh.renderOrder = state === 'ghost' ? 1 : 0;
    }
    for (const { line, accent } of view.lines) {
      line.material = this.materials.edge(accent, state);
      line.renderOrder = state === 'ghost' ? 2 : 0;
    }
    return true;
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
  visibleMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const v of this.elements.values()) {
      if (v.state === 'hidden') continue;
      for (const { mesh, role } of v.meshes) if (role !== 'glass') out.push(mesh);
    }
    return out;
  }

  dispose(): void {
    for (const v of this.elements.values()) {
      for (const { mesh } of v.meshes) mesh.geometry.dispose();
      for (const { line } of v.lines) line.geometry.dispose();
    }
    for (const r of this.rooms.values()) r.proxy.geometry.dispose();
    this.proxyMaterial.dispose();
    this.root.removeFromParent();
  }
}
