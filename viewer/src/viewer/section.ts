/**
 * The cut faces of the level cut-away: where a horizontal plane at `z` passes through
 * the walls and stairs of a level, minus the doors and windows it crosses, drawn as
 * a flat dark face with its outline. The walls themselves are clipped by the same
 * plane (Materials.setClip).
 */
import * as THREE from 'three';
import type { BuiltHouse } from '../build/house';
import { difference, rings as flatRings, union, type Ring } from '../geom/clip';
import { PlanarBuilder } from '../geom/planar';
import type { Vec3 } from '../house/types';
import type { Materials } from './materials';

export function buildSection(built: BuiltHouse, levelIndex: number, z: number, materials: Materials): THREE.Group | null {
  const sec = built.sections[levelIndex];
  if (!sec) return null;
  const cut: Ring[] = [];
  for (const w of sec.walls) {
    // A sloped top counts where most of the wall stands above the cut.
    if (w.baseZ < z && z < (w.topMin + w.topMax) / 2) cut.push(...flatRings(w.regions));
  }
  const stairCut: Ring[] = [];
  for (const st of sec.stairs) {
    if (st.bottom >= z) continue;
    st.treads.forEach((t, k) => {
      if (st.tops[k] > z) stairCut.push(t);
    });
  }
  const holes = sec.openings.filter((o) => o.z0 < z && z < o.z1).map((o) => o.rect);
  const walls = holes.length ? difference(cut, holes) : union(cut);
  const stairs = union(stairCut);
  if (walls.length === 0 && stairs.length === 0) return null;
  const b = new PlanarBuilder();
  const lift = (r: Ring) => r.map(([x, y]) => [x, y, z] as Vec3);
  for (const p of walls) b.add('walls', lift(p.outer), p.holes.map(lift));
  for (const p of stairs) b.add('stairs', lift(p.outer), p.holes.map(lift));
  const group = new THREE.Group();
  group.name = 'section';
  for (const [owner, g] of b.build()) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.normals, 3));
    group.add(new THREE.Mesh(geo, owner === 'stairs' ? materials.solid.stair : materials.section));
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(g.edges, 3));
    group.add(new THREE.LineSegments(lg, materials.sectionEdge));
  }
  return group;
}

export function disposeGroup(g: THREE.Object3D | null): void {
  if (!g) return;
  g.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments || o instanceof THREE.Line) o.geometry.dispose();
  });
  g.removeFromParent();
}
