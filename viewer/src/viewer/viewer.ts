/**
 * The viewer: a self-contained three.js view of a house behind a small API, so the
 * phase 2 React site can mount it as is:
 *
 *   const viewer = createViewer(container, house, { ghostStrength: 0.35 });
 *   viewer.enterRoom('keuken');
 *   viewer.goHome();
 *
 * UI (buttons, room list, slider) is not part of it; see src/page for the thin page.
 */
import * as THREE from 'three';
import type { House, Vec2, Vec3 } from '../house/types';
import { buildHouse, type BuiltElement, type BuiltHouse, type BuiltRoom } from '../build/house';
import { configureWorldAxes, toWorld } from '../geom/coords';
import { difference, distanceToRings, pointInRings } from '../geom/clip';
import { Materials, palette, type ElementState } from './materials';
import { HouseModel } from './model';
import { Navigator, type NavMode, type Pose, type Projection } from './navigator';

export interface ViewerOptions {
  /** 0 = edges only … 1 = almost solid. Default 0.3. */
  ghostStrength?: number;
  /** Ghost whatever stands between the camera and the focus point. Default true. */
  fallAway?: boolean;
  /** Cap on the device pixel ratio. Default 2. */
  maxPixelRatio?: number;
}

export interface RoomInfo {
  id: string;
  name: string;
  outdoor: boolean;
  levelId: string;
  levelName: string;
  /** The most interior point of the room, on its floor: where a label goes. */
  anchor: Vec3;
}

export interface ViewerEvents {
  /** The current room changed (null: none, the overview). */
  roomchange: string | null;
  /** The house was rebuilt (setHouse). */
  housechange: BuiltHouse;
}

export interface Viewer {
  readonly canvas: HTMLCanvasElement;
  setHouse(house: House): void;
  rooms(): RoomInfo[];
  levels(): { id: string; name: string }[];
  currentRoom(): string | null;
  /** Fly into a room, at eye height. `direction` is a plan direction to look along. */
  enterRoom(id: string, opts?: { animate?: boolean; direction?: Vec2 }): void;
  goHome(opts?: { animate?: boolean }): void;
  /**
   * Named viewpoints: overview; elev-bottom|top|left|right (the facade facing that edge
   * of the ground-floor drawing, orthographic); top-<level> (plan view of that level,
   * orthographic, higher levels and roofs hidden); room-<id>.
   */
  setView(name: string): boolean;
  views(): string[];
  setGhostStrength(s: number): void;
  ghostStrength(): number;
  setFallAway(on: boolean): void;
  /** Show the house up to this level only (null: everything). Roofs hide. */
  setLevelCut(levelId: string | null): void;
  /** Build warnings of the current house. */
  warnings(): string[];
  /** Canvas position (CSS px) of a world point (plan cm, absolute z), or null behind the camera. */
  toScreen(p: Vec3): Vec2 | null;
  on<K extends keyof ViewerEvents>(event: K, fn: (value: ViewerEvents[K]) => void): () => void;
  /** Resolves once a frame has been drawn with no camera animation running. */
  idle(): Promise<void>;
  dispose(): void;
}

const EYE_HEIGHT = 160;
const OVERVIEW_FOV = 40;
const HOME_AZIMUTH = THREE.MathUtils.degToRad(-115);
const HOME_ELEVATION = THREE.MathUtils.degToRad(28);

export function createViewer(container: HTMLElement, house: House, options: ViewerOptions = {}): Viewer {
  configureWorldAxes();

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, options.maxPixelRatio ?? 2));
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(palette.background);
  const hemi = new THREE.HemisphereLight(0xffffff, 0xcfc8bc, 2.1);
  hemi.position.set(0, 0, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(-0.55, -1, 1.3);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xffffff, 0.35);
  fill.position.set(0.8, 0.6, 0.4);
  scene.add(fill);

  const materials = new Materials();
  let ghostStrength = options.ghostStrength ?? 0.3;
  materials.setGhostStrength(ghostStrength);
  let fallAway = options.fallAway ?? true;
  let levelCut: number | null = null;
  let currentRoom: string | null = null;

  let built = buildHouse(house);
  let model = new HouseModel(built, materials);
  scene.add(model.root);
  let ground = makeGround(built);
  scene.add(ground);

  const raycaster = new THREE.Raycaster();
  const ndc = (x: number, y: number) =>
    new THREE.Vector2((x / Math.max(1, container.clientWidth)) * 2 - 1, -(y / Math.max(1, container.clientHeight)) * 2 + 1);

  const pickSolid = (x: number, y: number): THREE.Intersection | null => {
    raycaster.setFromCamera(ndc(x, y), nav.camera);
    const hits = raycaster.intersectObjects(model.solidMeshes(), false);
    return hits[0] ?? null;
  };

  let dirty = true;
  const nav = new Navigator(renderer.domElement, {
    pick: (x, y) => pickSolid(x, y)?.point.clone() ?? null,
    onChange: () => {
      dirty = true;
    },
    onDoubleTap: (x, y) => {
      const id = pickRoom(x, y);
      if (id) {
        const f = nav.forward();
        enterRoom(id, { direction: [f.x, f.y] });
      }
    },
  });
  setSceneBounds();

  const listeners = new Map<keyof ViewerEvents, Set<(v: unknown) => void>>();
  const emit = <K extends keyof ViewerEvents>(k: K, v: ViewerEvents[K]) => {
    for (const fn of listeners.get(k) ?? []) fn(v);
  };
  const setCurrentRoom = (id: string | null) => {
    if (id === currentRoom) return;
    currentRoom = id;
    dirty = true;
    emit('roomchange', id);
  };

  // --- states: solid, ghost, hidden -------------------------------------------------

  function occlusionFocus(): THREE.Vector3 | null {
    if (nav.projection === 'ortho') return null;
    const ft = nav.flightTarget();
    if (ft && ft.mode === 'look') return ft.pose.position;
    if (ft) return nav.target;
    return nav.mode === 'orbit' ? nav.target : null;
  }

  function blocks(e: BuiltElement, C: THREE.Vector3, F: THREE.Vector3): boolean {
    const b = e.blocker;
    if (!b) return false;
    const dx = F.x - C.x;
    const dy = F.y - C.y;
    const dz = F.z - C.z;
    const L = Math.hypot(dx, dy, dz);
    if (L < 1) return false;
    const [nx, ny, nz] = b.n;
    const den = nx * dx + ny * dy + nz * dz;
    if (Math.abs(den) < 1e-9) return false;
    const t = (nx * (b.origin[0] - C.x) + ny * (b.origin[1] - C.y) + nz * (b.origin[2] - C.z)) / den;
    if (t <= 0 || t >= 1 - 15 / L) return false;
    const X = [C.x + dx * t - b.origin[0], C.y + dy * t - b.origin[1], C.z + dz * t - b.origin[2]];
    const p: Vec2 = [X[0] * b.u[0] + X[1] * b.u[1] + X[2] * b.u[2], X[0] * b.v[0] + X[1] * b.v[1] + X[2] * b.v[2]];
    if (pointInRings(p, b.rings)) return true;
    const margin = THREE.MathUtils.clamp(0.06 * L, 20, 150);
    return distanceToRings(p, b.rings) < margin;
  }

  function cutHides(e: BuiltElement): boolean {
    if (levelCut === null) return false;
    if (e.kind === 'roof') return true;
    if (e.kind === 'slab') return e.bbox.max[2] > built.levels[levelCut].elevation + 50;
    return e.levelIndex > levelCut;
  }

  function refreshStates(): void {
    const C = nav.position;
    const F = occlusionFocus();
    // Standing outdoors (a terrace, the plaats) is like the overview: the house is solid.
    const cur = currentRoom ? model.rooms.get(currentRoom)?.built ?? null : null;
    const room = cur && !cur.outdoor ? cur : null;
    const states = new Map<string, ElementState>();
    for (const v of model.elements.values()) {
      const e = v.built;
      if (e.kind === 'opening') continue;
      let st: ElementState;
      if (cutHides(e)) st = 'hidden';
      else if (room) st = room.members.has(e.id) && !(F && blocks(e, C, F)) ? 'solid' : 'ghost';
      else st = fallAway && F && blocks(e, C, F) ? 'ghost' : 'solid';
      states.set(e.id, st);
      model.setState(v, st);
    }
    for (const v of model.elements.values()) {
      if (v.built.kind !== 'opening') continue;
      const host = v.built.host ? states.get(v.built.host) : undefined;
      model.setState(v, cutHides(v.built) ? 'hidden' : host ?? 'solid');
    }
  }

  // --- rooms ---------------------------------------------------------------------

  /**
   * The room a double-click means: the indoor room whose inside is visible at that
   * point; else the indoor room right behind the surface hit (an exterior wall seen
   * from outside); else an outdoor area (terrace, plaats) under the cursor.
   */
  function pickRoom(x: number, y: number): string | null {
    raycaster.setFromCamera(ndc(x, y), nav.camera);
    const ray = raycaster.ray;
    const solid = raycaster.intersectObjects(model.solidMeshes(), false)[0];
    const ts = solid ? solid.distance : Infinity;
    const visible = [...model.rooms.values()].filter((r) => levelCut === null || r.built.levelIndex <= levelCut);
    const indoor = visible.filter((r) => !r.built.outdoor);
    const outdoor = visible.filter((r) => r.built.outdoor);
    const inside = (r: BuiltRoom, p: THREE.Vector3) =>
      p.z >= r.floorZ - 1 && p.z <= r.ceilingZ + 1 && pointInRings([p.x, p.y], r.rings);
    const before = Number.isFinite(ts) ? ray.at(Math.max(0, ts - 2), new THREE.Vector3()) : null;

    if (before) {
      const hit = indoor.find((r) => inside(r.built, before));
      if (hit) return hit.built.room.id;
    }
    const firstEntry = (rooms: typeof visible, after: number) => {
      let best: string | null = null;
      let bestT = Infinity;
      for (const r of rooms) {
        for (const h of raycaster.intersectObject(r.proxy, false)) {
          if (h.distance >= after && h.distance < bestT) {
            bestT = h.distance;
            best = r.built.room.id;
          }
        }
      }
      return best;
    };
    const behind = Number.isFinite(ts) ? firstEntry(indoor, ts - 2) : null;
    if (behind) return behind;
    if (before) {
      const hit = outdoor.find((r) => inside(r.built, before));
      if (hit) return hit.built.room.id;
    }
    // Nothing solid under the cursor: where the ray meets an outdoor floor, else the
    // first room it enters.
    for (const r of outdoor) {
      const t = (r.built.floorZ - ray.origin.z) / ray.direction.z;
      if (t > 0 && Number.isFinite(t)) {
        const p = ray.at(t, new THREE.Vector3());
        if (pointInRings([p.x, p.y], r.built.rings)) return r.built.room.id;
      }
    }
    return Number.isFinite(ts) ? null : firstEntry(visible, 0);
  }

  /**
   * The plan direction to look along on entering a room: the longest view across it,
   * standing back from its centre, preferring directions close to `prefer` (the way the
   * camera already faces) so the turn stays small.
   */
  function viewDirection(r: BuiltRoom, prefer?: Vec2): Vec2 {
    const c = r.interior ?? centroid(r.rings[0]);
    const stand = pointInRings(c, r.standRings) ? r.standRings : r.rings;
    const pl = prefer ? Math.hypot(prefer[0], prefer[1]) : 0;
    let best: Vec2 = [0, 1];
    let bestScore = -1;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + Math.PI / 2;
      const d: Vec2 = [Math.cos(a), Math.sin(a)];
      const depth = runInside(c, d, r.rings) + 0.75 * runInside(c, [-d[0], -d[1]], stand);
      const align = pl > 1e-3 ? (d[0] * prefer![0] + d[1] * prefer![1]) / pl : 0;
      const w = r.outdoor ? 0.8 : 0.35;
      const score = depth * (1 - w + w * Math.max(0, align));
      if (score > bestScore + 1e-6) {
        bestScore = score;
        best = d;
      }
    }
    return best;
  }

  function roomPose(r: BuiltRoom, dir: Vec2): Pose {
    const [dx, dy] = dir;
    const c = r.interior ?? centroid(r.rings[0]);
    const stand = pointInRings(c, r.standRings) ? r.standRings : r.rings;
    const back = runInside(c, [-dx, -dy], stand);
    const p: Vec2 = [c[0] - dx * back * 0.75, c[1] - dy * back * 0.75];
    const eye = new THREE.Vector3(p[0], p[1], r.floorZ + EYE_HEIGHT);
    const target = eye.clone().add(new THREE.Vector3(dx * 200, dy * 200, -28));
    return { position: eye, target, fov: lookFov() };
  }

  function lookFov(): number {
    const hHalf = THREE.MathUtils.degToRad(42);
    const v = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(hHalf) / nav.aspect));
    return THREE.MathUtils.clamp(v, 60, 90);
  }

  function enterRoom(id: string, opts: { animate?: boolean; direction?: Vec2 } = {}): void {
    const rv = model.rooms.get(id);
    if (!rv) return;
    let prefer = opts.direction;
    if (rv.built.outdoor) {
      // Outdoors, face the house.
      const c = rv.built.interior ?? centroid(rv.built.rings[0]);
      prefer = [nav.sceneCenter.x - c[0], nav.sceneCenter.y - c[1]];
    }
    const dir = viewDirection(rv.built, prefer);
    const pose = roomPose(rv.built, dir);
    if (levelCut !== null && rv.built.levelIndex > levelCut) levelCut = null;
    setCurrentRoom(id);
    if (opts.animate === false) nav.setPose(pose, 'look');
    else nav.flyTo(pose, 'look');
    dirty = true;
  }

  // --- viewpoints ------------------------------------------------------------------

  function homePose(): Pose {
    const b = built.bbox;
    const c = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    const w = new THREE.Vector3(
      Math.cos(HOME_ELEVATION) * Math.cos(HOME_AZIMUTH),
      Math.cos(HOME_ELEVATION) * Math.sin(HOME_AZIMUTH),
      Math.sin(HOME_ELEVATION),
    );
    const r = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), w).normalize();
    const u = new THREE.Vector3().crossVectors(w, r);
    const tv = Math.tan(THREE.MathUtils.degToRad(OVERVIEW_FOV) / 2) * 0.88;
    const th = tv * nav.aspect;
    // The nearest distance at which all eight corners of the bounding box fit.
    let dist = 0;
    for (const x of [b.min[0], b.max[0]])
      for (const y of [b.min[1], b.max[1]])
        for (const z of [b.min[2], b.max[2]]) {
          const o = new THREE.Vector3(x, y, z).sub(c);
          const dz = o.dot(w);
          dist = Math.max(dist, dz + Math.abs(o.dot(r)) / th, dz + Math.abs(o.dot(u)) / tv);
        }
    return { position: c.clone().addScaledVector(w, Math.max(dist, 300)), target: c, fov: OVERVIEW_FOV };
  }

  function goHome(opts: { animate?: boolean } = {}): void {
    setCurrentRoom(null);
    levelCut = null;
    const pose = homePose();
    if (opts.animate === false || nav.projection === 'ortho') nav.setPose(pose, 'orbit');
    else nav.flyTo(pose, 'orbit');
    dirty = true;
  }

  function drawingPose(view: 'bottom' | 'top' | 'left' | 'right' | 'plan', z?: number): Pose {
    const b = built.bbox;
    const c = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, z ?? (b.min[2] + b.max[2]) / 2);
    const ex = b.max[0] - b.min[0];
    const ey = b.max[1] - b.min[1];
    const ez = b.max[2] - b.min[2];
    const D = 2 * Math.hypot(ex, ey, ez) + 1000;
    const a = nav.aspect;
    const fit = (w: number, h: number) => 1.08 * Math.max(h / 2, w / 2 / a);
    const at = (dx: number, dy: number, dz: number, hh: number): Pose => ({
      position: c.clone().add(new THREE.Vector3(dx, dy, dz).multiplyScalar(D)),
      target: c,
      fov: OVERVIEW_FOV,
      orthoHalfHeight: hh,
    });
    switch (view) {
      case 'bottom':
        return at(0, -1, 0, fit(ex, ez));
      case 'top':
        return at(0, 1, 0, fit(ex, ez));
      case 'left':
        return at(-1, 0, 0, fit(ey, ez));
      case 'right':
        return at(1, 0, 0, fit(ey, ez));
      case 'plan':
        return at(0, -Math.cos(THREE.MathUtils.degToRad(89.5)), Math.sin(THREE.MathUtils.degToRad(89.5)), fit(ex, ey));
    }
  }

  function setView(name: string): boolean {
    const show = (pose: Pose, mode: NavMode, projection: Projection, cut: number | null, room: string | null) => {
      levelCut = cut;
      setCurrentRoom(room);
      nav.setPose(pose, mode, projection);
      dirty = true;
    };
    if (name === 'overview' || name === 'home') {
      show(homePose(), 'orbit', 'perspective', null, null);
      return true;
    }
    const elev = /^elev-(bottom|top|left|right)$/.exec(name);
    if (elev) {
      show(drawingPose(elev[1] as 'bottom'), 'orbit', 'ortho', null, null);
      return true;
    }
    const top = /^top-(.+)$/.exec(name);
    if (top) {
      const li = built.levels.findIndex((l) => l.id === top[1]);
      if (li < 0) return false;
      show(drawingPose('plan', built.levels[li].elevation), 'orbit', 'ortho', li, null);
      return true;
    }
    const room = /^room-(.+)$/.exec(name);
    if (room) {
      if (!model.rooms.has(room[1])) return false;
      levelCut = null;
      nav.projection = 'perspective';
      enterRoom(room[1], { animate: false });
      return true;
    }
    return false;
  }

  function views(): string[] {
    return [
      'overview',
      'elev-bottom',
      'elev-right',
      'elev-top',
      'elev-left',
      ...built.levels.map((l) => `top-${l.id}`),
      ...built.rooms.map((r) => `room-${r.room.id}`),
    ];
  }

  // --- house (re)building ------------------------------------------------------------

  function setSceneBounds(): void {
    const b = built.bbox;
    nav.sceneCenter.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    nav.sceneRadius = Math.max(100, 0.5 * Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]));
    nav.apply();
  }

  function setHouse(h: House): void {
    const next = buildHouse(h);
    model.dispose();
    scene.remove(ground);
    disposeGround(ground);
    built = next;
    model = new HouseModel(built, materials);
    scene.add(model.root);
    ground = makeGround(built);
    scene.add(ground);
    if (levelCut !== null && levelCut >= built.levels.length) levelCut = null;
    if (currentRoom && !model.rooms.has(currentRoom)) setCurrentRoom(null);
    setSceneBounds();
    dirty = true;
    emit('housechange', built);
  }

  // --- loop ---------------------------------------------------------------------------

  let idleWaiters: (() => void)[] = [];
  let raf = 0;
  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h, false);
    nav.setSize(w, h);
    dirty = true;
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const animating = nav.update(now);
    if (!dirty && !animating) return;
    dirty = false;
    refreshStates();
    renderer.render(scene, nav.camera);
    if (!animating && !nav.flying && idleWaiters.length) {
      const w = idleWaiters;
      idleWaiters = [];
      for (const fn of w) fn();
    }
  };
  goHome({ animate: false });
  raf = requestAnimationFrame(loop);

  return {
    canvas: renderer.domElement,
    setHouse,
    rooms: () =>
      built.rooms.map((r) => ({
        id: r.room.id,
        name: r.room.name,
        outdoor: r.outdoor,
        levelId: built.levels[r.levelIndex].id,
        levelName: built.levels[r.levelIndex].name,
        anchor: [...(r.interior ?? centroid(r.rings[0])), r.floorZ] as Vec3,
      })),
    levels: () => built.levels.map((l) => ({ id: l.id, name: l.name })),
    currentRoom: () => currentRoom,
    enterRoom,
    goHome,
    setView,
    views,
    setGhostStrength(s: number) {
      ghostStrength = THREE.MathUtils.clamp(s, 0, 1);
      materials.setGhostStrength(ghostStrength);
      dirty = true;
    },
    ghostStrength: () => ghostStrength,
    setFallAway(on: boolean) {
      fallAway = on;
      dirty = true;
    },
    setLevelCut(levelId: string | null) {
      const i = levelId === null ? -1 : built.levels.findIndex((l) => l.id === levelId);
      levelCut = i >= 0 ? i : null;
      dirty = true;
    },
    warnings: () => [...built.warnings],
    toScreen(p: Vec3) {
      const v = toWorld(p[0], p[1], p[2]).project(nav.camera);
      if (v.z > 1 || v.z < -1) return null;
      return [((v.x + 1) / 2) * container.clientWidth, ((1 - v.y) / 2) * container.clientHeight];
    },
    on(event, fn) {
      let set = listeners.get(event);
      if (!set) listeners.set(event, (set = new Set()));
      const f = fn as (v: unknown) => void;
      set.add(f);
      return () => set.delete(f);
    },
    idle() {
      dirty = true;
      return new Promise<void>((resolve) => idleWaiters.push(resolve));
    },
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      nav.dispose();
      model.dispose();
      disposeGround(ground);
      materials.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

/**
 * A calm ground disc just below peil that fades into the background, left open over
 * sunken floors so they show.
 */
function makeGround(built: BuiltHouse): THREE.Mesh {
  const b = built.bbox;
  const cx = (b.min[0] + b.max[0]) / 2;
  const cy = (b.min[1] + b.max[1]) / 2;
  const R = Math.max(800, 2.2 * Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1]));
  const disc: Vec2[] = [];
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    disc.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
  }
  const region = built.groundFootprint.length ? difference([disc], built.groundFootprint) : [{ outer: disc, holes: [] }];
  const shapes = region.map((p) => {
    const s = new THREE.Shape(p.outer.map(([x, y]) => new THREE.Vector2(x, y)));
    s.holes = p.holes.map((h) => new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
    return s;
  });
  const geo = new THREE.ShapeGeometry(shapes, 1);
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - cx) / (2 * R) + 0.5, (pos.getY(i) - cy) / (2 * R) + 0.5);
  geo.translate(0, 0, (built.levels[0]?.elevation ?? 0) - 0.5);

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g = canvas.getContext('2d')!;
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.9)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.MeshBasicMaterial({
    color: palette.ground,
    alphaMap: tex,
    transparent: true,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ground';
  mesh.renderOrder = -1;
  return mesh;
}

function disposeGround(m: THREE.Mesh): void {
  m.geometry.dispose();
  const mat = m.material as THREE.MeshBasicMaterial;
  mat.alphaMap?.dispose();
  mat.dispose();
}

function centroid(r: Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const p of r) {
    x += p[0];
    y += p[1];
  }
  return [x / r.length, y / r.length];
}

function runInside(c: Vec2, d: Vec2, rings: Vec2[][]): number {
  let run = 0;
  for (let t = 5; t < 3000; t += 5) {
    if (!pointInRings([c[0] + d[0] * t, c[1] + d[1] * t], rings)) break;
    run = t;
  }
  return run;
}
