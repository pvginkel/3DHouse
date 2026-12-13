import type * as THREE from 'three';
import type { BuiltHouse } from '../build/house';
import type { Materials } from './materials';
import type { HouseModel } from './model';
import type { Navigator } from './navigator';
import type { Overlay } from './overlay';

/** What the viewer's feature modules (dimensions, ruler, walking, underlays) share. */
export interface ViewerCtx {
  readonly container: HTMLElement;
  readonly overlay: Overlay;
  readonly scene: THREE.Scene;
  readonly nav: Navigator;
  readonly materials: Materials;
  built(): BuiltHouse;
  model(): HouseModel;
  /** Ask for a new frame. */
  invalidate(): void;
  /** A raycaster through a canvas position (CSS px). */
  raycaster(x: number, y: number): THREE.Raycaster;
}
