/**
 * Walking inside, Street View style: a marker on the floor under the pointer, a
 * click or tap walks there at eye height, and WASD / the arrow keys walk too
 * (←/→ turn). A click on a stair takes you up or down it to the other floor.
 */
import * as THREE from 'three';
import type { ViewerCtx } from './context';
import type { ElementView } from './model';
import { palette } from './materials';

export const EYE_HEIGHT = 160;
const SPEED = 150;
const TURN = 1.3;
const FLOOR_KINDS = new Set(['slab', 'stair', 'room-floor']);

export interface WalkTarget {
  /** Floor point to stand on. */
  point: THREE.Vector3;
  stair?: ElementView;
}

export class Walker {
  private readonly marker = new THREE.Group();
  private readonly keys = new Set<string>();
  private readonly onKey: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onBlur: () => void;

  constructor(
    private readonly ctx: ViewerCtx,
    private readonly hooks: { moved(): void; enabled(): boolean },
  ) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(17, 23, 48),
      new THREE.MeshBasicMaterial({ color: palette.accentDark, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    );
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(17, 48),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    );
    this.marker.add(disc, ring);
    this.marker.renderOrder = 5;
    this.marker.visible = false;
    this.marker.name = 'walk-marker';
    ctx.scene.add(this.marker);

    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    };
    this.onKey = (e) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (!['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) return;
      if (!this.hooks.enabled()) return;
      if (k.startsWith('arrow')) e.preventDefault();
      this.keys.add(k);
      this.ctx.invalidate();
    };
    this.onKeyUp = (e) => this.keys.delete(e.key.toLowerCase());
    this.onBlur = () => this.keys.clear();
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  /** The floor (or stair) a click at a canvas position would walk to. */
  pick(x: number, y: number): WalkTarget | null {
    const model = this.ctx.model();
    const hits = this.ctx.raycaster(x, y).intersectObjects(model.visibleMeshes(), false);
    for (const h of hits) {
      const v = model.element(h.object);
      if (!v) continue;
      const nz = h.face?.normal.z ?? 0;
      if (FLOOR_KINDS.has(v.built.kind) && nz > 0.7) {
        return v.built.kind === 'stair' ? { point: h.point.clone(), stair: v } : { point: h.point.clone() };
      }
      // Something solid in the way; ghosts are looked through.
      if (v.state === 'solid') return null;
    }
    return null;
  }

  hover(x: number, y: number): void {
    const t = this.hooks.enabled() ? this.pick(x, y) : null;
    const show = !!t && !t.stair;
    if (show) this.marker.position.set(t!.point.x, t!.point.y, t!.point.z + 0.5);
    if (this.marker.visible !== show || show) {
      this.marker.visible = show;
      this.ctx.invalidate();
    }
  }

  hideMarker(): void {
    if (!this.marker.visible) return;
    this.marker.visible = false;
    this.ctx.invalidate();
  }

  /** Walks to the floor under a canvas position. Returns false when there is none. */
  tap(x: number, y: number): boolean {
    const t = this.pick(x, y);
    if (!t) return false;
    let dest = t.point;
    const st = t.stair?.built.stair;
    if (st) {
      // Up when standing below its middle, else down; step off onto the floor.
      const feet = this.ctx.nav.position.z - EYE_HEIGHT;
      const up = feet < (st.bottom + st.top) / 2;
      const p = st.path;
      const [a, b] = up ? [p[p.length - 2], p[p.length - 1]] : [p[1], p[0]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      dest = new THREE.Vector3(b[0] + ((b[0] - a[0]) / l) * 45, b[1] + ((b[1] - a[1]) / l) * 45, up ? st.top : st.bottom);
    } else {
      this.marker.position.set(dest.x, dest.y, dest.z + 0.5);
      this.marker.visible = true;
    }
    this.walkTo(dest);
    return true;
  }

  walkTo(floorPoint: THREE.Vector3): void {
    const nav = this.ctx.nav;
    const eye = floorPoint.clone().setZ(floorPoint.z + EYE_HEIGHT);
    const fwd = nav.forward();
    const dist = Math.max(1, nav.position.distanceTo(nav.target));
    const ms = THREE.MathUtils.clamp((nav.position.distanceTo(eye) / 260) * 1000, 350, 1800);
    nav.flyTo(
      { position: eye, target: eye.clone().addScaledVector(fwd, dist), fov: nav.perspective.fov },
      'look',
      () => {
        this.hideMarker();
        this.hooks.moved();
      },
      ms,
    );
  }

  /** Keyboard walking. Returns true while moving. */
  update(dtMs: number): boolean {
    const nav = this.ctx.nav;
    if (this.keys.size === 0 || nav.mode !== 'look' || nav.flying || !this.hooks.enabled()) return false;
    const k = this.keys;
    const dt = Math.min(dtMs, 100) / 1000;
    let f = 0;
    let s = 0;
    let turn = 0;
    if (k.has('w') || k.has('arrowup')) f += 1;
    if (k.has('s') || k.has('arrowdown')) f -= 1;
    if (k.has('d')) s += 1;
    if (k.has('a')) s -= 1;
    if (k.has('arrowleft')) turn += 1;
    if (k.has('arrowright')) turn -= 1;
    if (turn) nav.turnBy(turn * TURN * dt);
    if (!f && !s) return turn !== 0;

    const fwd = nav.forward();
    const h = new THREE.Vector2(fwd.x, fwd.y);
    if (h.lengthSq() < 1e-6) return true;
    h.normalize();
    const move = new THREE.Vector3(h.x * f + h.y * s, h.y * f - h.x * s, 0);
    move.normalize().multiplyScalar(SPEED * (k.has('shift') ? 2 : 1) * dt);
    const pos = nav.position;
    const feet = pos.z - EYE_HEIGHT;
    if (this.blocked(pos, feet, move)) return true;
    const floor = this.floorBelow(pos.x + move.x, pos.y + move.y, feet);
    if (floor === null) return true;
    const want = floor + EYE_HEIGHT;
    move.z = (want - pos.z) * Math.min(1, dt * 12);
    nav.moveBy(move);
    this.hooks.moved();
    return true;
  }

  /** Walls within reach along the move, at knee and head height. Doors are open. */
  private blocked(pos: THREE.Vector3, feet: number, move: THREE.Vector3): boolean {
    const dir = move.clone().normalize();
    const walls: THREE.Mesh[] = [];
    for (const v of this.ctx.model().elements.values()) {
      if (v.state !== 'hidden' && v.built.kind === 'wall') for (const m of v.meshes) walls.push(m.mesh);
    }
    const rc = new THREE.Raycaster();
    rc.far = move.length() + 25;
    for (const dz of [40, 150]) {
      rc.set(new THREE.Vector3(pos.x, pos.y, feet + dz), dir);
      if (rc.intersectObjects(walls, false).length) return true;
    }
    return false;
  }

  /** The floor under a plan point, at most a step above the current feet. */
  floorBelow(x: number, y: number, feet: number): number | null {
    const floors: THREE.Mesh[] = [];
    for (const v of this.ctx.model().elements.values()) {
      if (v.state !== 'hidden' && FLOOR_KINDS.has(v.built.kind)) for (const m of v.meshes) floors.push(m.mesh);
    }
    const rc = new THREE.Raycaster(new THREE.Vector3(x, y, feet + 60), new THREE.Vector3(0, 0, -1), 0, 400);
    const hit = rc.intersectObjects(floors, false).find((h) => (h.face?.normal.z ?? 0) > 0.7);
    return hit ? hit.point.z : null;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.marker.removeFromParent();
    this.marker.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
}
