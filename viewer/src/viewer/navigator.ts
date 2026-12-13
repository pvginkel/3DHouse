/**
 * Camera navigation, for mouse and touch alike (pointer events).
 *
 * Orbit mode (outside, or overview):
 *   drag / one finger        rotate around the focus point
 *   right-drag, shift-drag,
 *   two fingers               pan
 *   wheel / pinch             zoom towards the point under the cursor
 * Look mode (standing in a room):
 *   drag / one finger        look around, the camera turns in place
 *   wheel / pinch             narrower or wider view
 * Both: double-click / double-tap is reported to the viewer.
 *
 * World space is z-up (geom/coords.ts). Zooming scales the camera and the focus
 * point towards the picked point, so that point stays under the cursor and the focus
 * follows into whatever is being looked at.
 */
import * as THREE from "three";
import { WORLD_UP } from "../geom/coords";

export type NavMode = "orbit" | "look";
export type Projection = "perspective" | "ortho";

export interface Pose {
  position: THREE.Vector3;
  target: THREE.Vector3;
  /** Vertical field of view in degrees (perspective). */
  fov: number;
  /** Half the view height in cm (orthographic). */
  orthoHalfHeight?: number;
}

export interface NavigatorHooks {
  /** World point on a solid surface under a canvas position (CSS px), or null. */
  pick(x: number, y: number): THREE.Vector3 | null;
  onDoubleTap?(x: number, y: number): void;
  onTap?(x: number, y: number, pointerType: string): void;
  /** Mouse moved with no button down. */
  onHover?(x: number, y: number): void;
  onLeave?(): void;
  /** The camera moved or changed. */
  onChange(): void;
}

interface Flight {
  from: Pose;
  to: Pose;
  mode: NavMode;
  t0: number;
  duration: number;
  done?: () => void;
}

type Gesture =
  | { kind: "rotate" }
  | { kind: "pan"; depth: number }
  | {
      kind: "pinch";
      dist: number;
      mid: THREE.Vector2;
      depth: number;
      rayDist: number;
    };

const MIN_ELEVATION = THREE.MathUtils.degToRad(-20);
const MAX_ELEVATION = THREE.MathUtils.degToRad(89.5);
const MAX_PITCH = THREE.MathUtils.degToRad(85);

export class Navigator {
  readonly perspective = new THREE.PerspectiveCamera(40, 1, 2, 100000);
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 100000);
  projection: Projection = "perspective";
  mode: NavMode = "orbit";
  readonly target = new THREE.Vector3();
  orthoHalfHeight = 500;
  /** Scene centre and radius, for clipping planes and zoom limits. */
  sceneCenter = new THREE.Vector3();
  sceneRadius = 1000;

  private width = 1;
  private height = 1;
  private flight: Flight | null = null;
  private pointers = new Map<number, THREE.Vector2>();
  private gesture: Gesture | null = null;
  private tap: {
    id: number;
    x: number;
    y: number;
    t: number;
    moved: boolean;
  } | null = null;
  private lastTap: { x: number; y: number; t: number } | null = null;
  private readonly listeners: [
    string,
    EventListener,
    AddEventListenerOptions?,
  ][] = [];

  constructor(
    private readonly el: HTMLElement,
    private readonly hooks: NavigatorHooks,
  ) {
    for (const cam of [this.perspective, this.ortho]) cam.up.copy(WORLD_UP);
    this.perspective.position.set(-1000, -1500, 800);
    el.style.touchAction = "none";
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      el.addEventListener(type, fn as EventListener, opts);
      this.listeners.push([type, fn as EventListener, opts]);
    };
    on("pointerdown", (e) => this.onPointerDown(e));
    on("pointermove", (e) => this.onPointerMove(e));
    on("pointerup", (e) => this.onPointerUp(e));
    on("pointercancel", (e) => this.onPointerUp(e, true));
    on("wheel", (e) => this.onWheel(e), { passive: false });
    on("contextmenu", (e) => e.preventDefault());
    on("pointerleave", () => this.hooks.onLeave?.());
  }

  get camera(): THREE.Camera {
    return this.projection === "ortho" ? this.ortho : this.perspective;
  }

  get position(): THREE.Vector3 {
    return this.perspective.position;
  }

  get flying(): boolean {
    return this.flight !== null;
  }

  dispose(): void {
    for (const [type, fn, opts] of this.listeners)
      this.el.removeEventListener(type, fn, opts);
  }

  setSize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.perspective.aspect = this.width / this.height;
    this.apply();
  }

  get aspect(): number {
    return this.width / this.height;
  }

  pose(): Pose {
    return {
      position: this.perspective.position.clone(),
      target: this.target.clone(),
      fov: this.perspective.fov,
      orthoHalfHeight: this.orthoHalfHeight,
    };
  }

  setPose(
    p: Pose,
    mode: NavMode,
    projection: Projection = "perspective",
  ): void {
    this.flight = null;
    this.mode = mode;
    this.projection = projection;
    this.perspective.position.copy(p.position);
    this.target.copy(p.target);
    this.perspective.fov = p.fov;
    if (p.orthoHalfHeight) this.orthoHalfHeight = p.orthoHalfHeight;
    this.apply();
    this.hooks.onChange();
  }

  flyTo(p: Pose, mode: NavMode, done?: () => void, durationMs?: number): void {
    this.projection = "perspective";
    const from = this.pose();
    const dist =
      from.position.distanceTo(p.position) +
      from.target.distanceTo(p.target) * 0.5;
    const duration =
      durationMs ?? THREE.MathUtils.clamp(500 + dist * 0.25, 700, 1500);
    this.flight = { from, to: p, mode, t0: performance.now(), duration, done };
    this.hooks.onChange();
  }

  /** Moves camera and focus together (walking). */
  moveBy(delta: THREE.Vector3): void {
    this.perspective.position.add(delta);
    this.target.add(delta);
    this.apply();
    this.hooks.onChange();
  }

  /** Turns the view about the vertical axis through the camera (look mode). */
  turnBy(yaw: number): void {
    const off = new THREE.Vector3().subVectors(
      this.target,
      this.perspective.position,
    );
    off.applyAxisAngle(WORLD_UP, yaw);
    this.target.copy(this.perspective.position).add(off);
    this.apply();
    this.hooks.onChange();
  }

  /** The destination while flying. */
  flightTarget(): { pose: Pose; mode: NavMode } | null {
    return this.flight
      ? { pose: this.flight.to, mode: this.flight.mode }
      : null;
  }

  /** Advances a flight. Returns true while the camera is animating. */
  update(now: number): boolean {
    const f = this.flight;
    if (!f) return false;
    const k = Math.min(1, (now - f.t0) / f.duration);
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    this.perspective.position.lerpVectors(f.from.position, f.to.position, e);
    this.target.lerpVectors(f.from.target, f.to.target, e);
    this.perspective.fov = THREE.MathUtils.lerp(f.from.fov, f.to.fov, e);
    if (k >= 1) this.finishFlight();
    else this.apply();
    this.hooks.onChange();
    return true;
  }

  private finishFlight(): void {
    const f = this.flight;
    if (!f) return;
    this.flight = null;
    this.mode = f.mode;
    this.perspective.position.copy(f.to.position);
    this.target.copy(f.to.target);
    this.perspective.fov = f.to.fov;
    this.apply();
    f.done?.();
  }

  forward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.subVectors(this.target, this.perspective.position).normalize();
  }

  /** Applies position/target/fov to both cameras and sets clipping planes. */
  apply(): void {
    const cam = this.perspective;
    cam.up.copy(WORLD_UP);
    cam.lookAt(this.target);
    const toCenter = cam.position.distanceTo(this.sceneCenter);
    const dist = cam.position.distanceTo(this.target);
    // Depth precision goes with near / distance, so near is as far out as the view
    // allows. Inside the house the nearest surface is unknown: a fiftieth of the focus
    // distance, at most 5 cm, rather than the 1 cm floor everywhere.
    const gap =
      toCenter > this.sceneRadius
        ? toCenter - this.sceneRadius
        : Math.min(dist, 250);
    cam.near = THREE.MathUtils.clamp(Math.min(dist, gap) / 50, 1, 200);
    cam.far = toCenter + this.sceneRadius * 2 + 2000;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();

    const o = this.ortho;
    // The orthographic camera stands well back on the same line of sight.
    const back = this.forward().multiplyScalar(-(this.sceneRadius * 3 + 1000));
    o.position.copy(this.target).add(back);
    o.up.copy(WORLD_UP);
    o.lookAt(this.target);
    const h = this.orthoHalfHeight;
    o.top = h;
    o.bottom = -h;
    o.left = -h * this.aspect;
    o.right = h * this.aspect;
    o.near = 1;
    o.far = this.sceneRadius * 8 + 4000;
    o.updateProjectionMatrix();
    o.updateMatrixWorld();
  }

  // --- input ------------------------------------------------------------------

  private local(e: PointerEvent | WheelEvent): THREE.Vector2 {
    const r = this.el.getBoundingClientRect();
    return new THREE.Vector2(e.clientX - r.left, e.clientY - r.top);
  }

  private onPointerDown(e: PointerEvent): void {
    if (e.pointerType === "mouse" && e.button > 2) return;
    if (this.flight) this.finishFlight();
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic events have no capturable pointer; moves still arrive on the element.
    }
    const p = this.local(e);
    this.pointers.set(e.pointerId, p);
    this.tap =
      this.pointers.size === 1
        ? {
            id: e.pointerId,
            x: p.x,
            y: p.y,
            t: performance.now(),
            moved: false,
          }
        : null;
    this.startGesture(e);
  }

  private startGesture(e?: PointerEvent): void {
    const pts = [...this.pointers.values()];
    if (pts.length === 1) {
      const wantsPan =
        !!e &&
        (e.button === 2 ||
          e.button === 1 ||
          e.shiftKey ||
          e.ctrlKey ||
          e.metaKey);
      if (wantsPan && this.mode === "orbit")
        this.gesture = {
          kind: "pan",
          depth: this.pickDepth(pts[0].x, pts[0].y),
        };
      else this.gesture = { kind: "rotate" };
    } else if (pts.length >= 2) {
      const [a, b] = pts;
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const hit = this.hooks.pick(mid.x, mid.y);
      const rayDist = hit
        ? hit.distanceTo(this.perspective.position)
        : this.perspective.position.distanceTo(this.target);
      this.gesture = {
        kind: "pinch",
        dist: a.distanceTo(b),
        mid,
        depth: this.pickDepth(mid.x, mid.y),
        rayDist,
      };
    }
  }

  private onPointerMove(e: PointerEvent): void {
    const prev = this.pointers.get(e.pointerId);
    if (!prev || !this.gesture) {
      if (e.pointerType === "mouse" && this.pointers.size === 0) {
        const p = this.local(e);
        this.hooks.onHover?.(p.x, p.y);
      }
      return;
    }
    const p = this.local(e);
    const dx = p.x - prev.x;
    const dy = p.y - prev.y;
    this.pointers.set(e.pointerId, p);
    if (
      this.tap &&
      this.tap.id === e.pointerId &&
      Math.hypot(p.x - this.tap.x, p.y - this.tap.y) > 6
    )
      this.tap.moved = true;

    const g = this.gesture;
    if (g.kind === "rotate") {
      if (this.mode === "look") this.look(dx, dy);
      else this.orbit(dx, dy);
    } else if (g.kind === "pan") {
      this.pan(dx, dy, g.depth);
    } else if (g.kind === "pinch" && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const dist = Math.max(1, a.distanceTo(b));
      const s = g.dist / dist;
      if (this.mode === "look") {
        this.zoomFov(s);
      } else {
        this.pan(mid.x - g.mid.x, mid.y - g.mid.y, g.depth);
        const P = this.rayPoint(mid.x, mid.y, g.rayDist);
        this.zoomAbout(P, s);
        g.rayDist *= s;
        g.depth *= s;
      }
      g.dist = dist;
      g.mid = mid;
    }
    this.apply();
    this.hooks.onChange();
  }

  private onPointerUp(e: PointerEvent, cancelled = false): void {
    if (!this.pointers.has(e.pointerId)) return;
    const p = this.local(e);
    this.pointers.delete(e.pointerId);
    const tap = this.tap;
    if (
      !cancelled &&
      tap &&
      tap.id === e.pointerId &&
      !tap.moved &&
      performance.now() - tap.t < 400
    ) {
      this.handleTap(p.x, p.y, e.pointerType);
    }
    if (tap && tap.id === e.pointerId) this.tap = null;
    if (this.pointers.size > 0) this.startGesture();
    else this.gesture = null;
  }

  private handleTap(x: number, y: number, pointerType: string): void {
    const now = performance.now();
    const last = this.lastTap;
    if (last && now - last.t < 450 && Math.hypot(x - last.x, y - last.y) < 30) {
      this.lastTap = null;
      this.hooks.onDoubleTap?.(x, y);
      return;
    }
    this.lastTap = { x, y, t: now };
    this.hooks.onTap?.(x, y, pointerType);
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    if (this.flight) this.finishFlight();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    const s = THREE.MathUtils.clamp(Math.exp(e.deltaY * unit * 0.0012), 0.5, 2);
    const p = this.local(e);
    if (this.mode === "look") this.zoomFov(s);
    else this.zoomAt(p.x, p.y, s);
    this.apply();
    this.hooks.onChange();
  }

  // --- camera moves ---------------------------------------------------------------

  private orbit(dx: number, dy: number): void {
    const k = Math.PI / this.height;
    const off = new THREE.Vector3().subVectors(
      this.perspective.position,
      this.target,
    );
    const r = off.length();
    let theta = Math.atan2(off.y, off.x);
    let phi = Math.asin(THREE.MathUtils.clamp(off.z / r, -1, 1));
    theta -= dx * k;
    phi = THREE.MathUtils.clamp(phi + dy * k, MIN_ELEVATION, MAX_ELEVATION);
    this.perspective.position.set(
      this.target.x + r * Math.cos(phi) * Math.cos(theta),
      this.target.y + r * Math.cos(phi) * Math.sin(theta),
      this.target.z + r * Math.sin(phi),
    );
  }

  private look(dx: number, dy: number): void {
    const k = THREE.MathUtils.degToRad(this.perspective.fov) / this.height;
    const dir = this.forward();
    const dist = Math.max(1, this.perspective.position.distanceTo(this.target));
    let yaw = Math.atan2(dir.y, dir.x);
    let pitch = Math.asin(THREE.MathUtils.clamp(dir.z, -1, 1));
    yaw += dx * k;
    pitch = THREE.MathUtils.clamp(pitch + dy * k, -MAX_PITCH, MAX_PITCH);
    dir.set(
      Math.cos(pitch) * Math.cos(yaw),
      Math.cos(pitch) * Math.sin(yaw),
      Math.sin(pitch),
    );
    this.target.copy(this.perspective.position).addScaledVector(dir, dist);
  }

  private pan(dx: number, dy: number, depth: number): void {
    const wpp =
      this.projection === "ortho"
        ? (2 * this.orthoHalfHeight) / this.height
        : (2 *
            Math.max(depth, 10) *
            Math.tan(THREE.MathUtils.degToRad(this.perspective.fov) / 2)) /
          this.height;
    const m = this.camera.matrixWorld;
    const right = new THREE.Vector3().setFromMatrixColumn(m, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(m, 1);
    const delta = right.multiplyScalar(-dx * wpp).addScaledVector(up, dy * wpp);
    this.perspective.position.add(delta);
    this.target.add(delta);
    this.apply();
  }

  private zoomFov(s: number): void {
    this.perspective.fov = THREE.MathUtils.clamp(
      this.perspective.fov * s,
      25,
      100,
    );
  }

  private zoomAt(x: number, y: number, s: number): void {
    const P =
      this.hooks.pick(x, y) ??
      this.planeHit(x, y) ??
      this.rayPoint(x, y, this.perspective.position.distanceTo(this.target));
    this.zoomAbout(P, s);
  }

  /** Scales camera and focus towards P (perspective) or the view towards P (ortho). */
  private zoomAbout(P: THREE.Vector3, s: number): void {
    if (this.projection === "ortho") {
      const h = THREE.MathUtils.clamp(
        this.orthoHalfHeight * s,
        50,
        this.sceneRadius * 4,
      );
      const k = 1 - h / this.orthoHalfHeight;
      const fwd = this.forward();
      const off = new THREE.Vector3().subVectors(P, this.target);
      off.addScaledVector(fwd, -off.dot(fwd)).multiplyScalar(k);
      this.target.add(off);
      this.perspective.position.add(off);
      this.orthoHalfHeight = h;
      return;
    }
    const pos = this.perspective.position;
    const toP = pos.distanceTo(P);
    if (s < 1 && toP * s < 25) s = Math.min(1, 25 / Math.max(toP, 1e-3));
    if (s > 1 && pos.distanceTo(this.sceneCenter) * s > this.sceneRadius * 12)
      return;
    if (Math.abs(s - 1) < 1e-6) return;
    pos.sub(P).multiplyScalar(s).add(P);
    this.target.sub(P).multiplyScalar(s).add(P);
    if (pos.distanceTo(this.target) < 20) {
      this.target.copy(pos).addScaledVector(this.forward(), 20);
    }
  }

  private ray(x: number, y: number): THREE.Ray {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(
      new THREE.Vector2((x / this.width) * 2 - 1, -(y / this.height) * 2 + 1),
      this.camera,
    );
    return rc.ray;
  }

  private rayPoint(x: number, y: number, dist: number): THREE.Vector3 {
    const r = this.ray(x, y);
    return r.at(dist, new THREE.Vector3());
  }

  /** Where the ray hits the horizontal plane through the focus point. */
  private planeHit(x: number, y: number): THREE.Vector3 | null {
    const r = this.ray(x, y);
    const plane = new THREE.Plane(WORLD_UP.clone(), -this.target.z);
    const hit = r.intersectPlane(plane, new THREE.Vector3());
    if (!hit || hit.distanceTo(r.origin) > this.sceneRadius * 6) return null;
    return hit;
  }

  private pickDepth(x: number, y: number): number {
    const fwd = this.forward();
    const hit = this.hooks.pick(x, y);
    const p = hit ?? this.target;
    return Math.max(
      10,
      new THREE.Vector3().subVectors(p, this.perspective.position).dot(fwd),
    );
  }
}
