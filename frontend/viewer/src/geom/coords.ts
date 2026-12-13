/**
 * The one place where house coordinates meet three.js.
 *
 * World space IS plan space: x to the right and y up on the ground-floor drawing
 * (y away from the reader), z up, all in centimetres, exactly as in house.yaml
 * (docs/house-format.md). Because the mapping is the identity, the generator
 * (src/build) writes house numbers straight into vertex positions; the viewer only
 * relies on WORLD_UP. Anything that takes positions from outside (URL parameters,
 * phase 2 note anchors) converts with `toWorld`.
 *
 * Changing the mapping (metres, y-up) means changing it here and giving the root
 * group of the house a matching transform.
 */
import * as THREE from 'three';

export const WORLD_UP = new THREE.Vector3(0, 0, 1);

/** Plan point (cm) and absolute height (cm) to world space. */
export function toWorld(x: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(x, y, z);
}

/** Makes new Object3Ds (cameras, lights) default to z-up. Call once before building a scene. */
export function configureWorldAxes(): void {
  THREE.Object3D.DEFAULT_UP.copy(WORLD_UP);
}
