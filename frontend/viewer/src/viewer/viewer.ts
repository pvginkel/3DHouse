/**
 * The viewer: a self-contained three.js view of a house behind a small API, so the
 * phase 2 React site can mount it as is:
 *
 *   const viewer = createViewer(container, house, { assetUrl });
 *   viewer.enterRoom('keuken');
 *   viewer.setLevel('bg');
 *   viewer.goHome();
 *
 * Buttons, room list, sliders and the plan inset are not part of it (src/ui); they
 * only use this API. What is anchored in 3D (labels, dimensions, the ruler, the walk
 * marker, the tags of the page's notes) is, so it moves with the camera.
 */
import * as THREE from 'three';
import type { House, Vec2, Vec3 } from '../house/types';
import { buildHouse, type BuiltElement, type BuiltHouse, type BuiltRoom } from '../build/house';
import { configureWorldAxes, toWorld } from '../geom/coords';
import { bounds, difference, distanceToRings, pointInRings, rings as flatRings, union, type Ring } from '../geom/clip';
import type { ViewerCtx } from './context';
import type { Anchor, NoAnchorReason } from './anchors';
import { Dimensions, type DimTarget } from './dimensions';
import { Materials, palette, type ElementState } from './materials';
import { HouseModel } from './model';
import { Navigator, type NavMode, type Pose, type Projection } from './navigator';
import { Notes, type NoteTag } from './notes';
import { Overlay, escapeHtml } from './overlay';
import { Ruler, type Snap } from './ruler';
import { buildSection, disposeGroup } from './section';
import { Underlays, type AssetUrl } from './underlays';
import { EYE_HEIGHT, Walker } from './walk';

export interface ViewerOptions {
  /** 0 = edges only … 1 = almost solid. Default 0.3. */
  ghostStrength?: number;
  /** Ghost whatever stands between the camera and the focus point. Default true. */
  fallAway?: boolean;
  /** Cap on the device pixel ratio. Default 2. */
  maxPixelRatio?: number;
  /** Height of the level cut-away's horizontal cut above the floor, cm. Default 120. */
  cutHeight?: number;
  /**
   * Inside a room, hide the levels above it (a strict cut-away). Default false: they
   * stay as ghosts, so looking up shows the room above through the ceiling.
   */
  roomHidesAbove?: boolean;
  /** URL of a file referenced by the house (underlay images), relative to model/. */
  assetUrl?: AssetUrl;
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

export interface ElementInfo {
  id: string;
  kind: string;
  name?: string;
  levelId: string | null;
  /** Walls: length along from→to; exterior or not. */
  length?: number;
  exterior?: boolean;
  /** Openings: type and panel count. */
  type?: string;
  panels?: number;
}

export interface ViewerState {
  room: string | null;
  /** The level of the cut-away or of the current room; null: all levels. */
  level: string | null;
  /** Walls of `level` are cut horizontally (plan view). */
  sectioned: boolean;
  mode: 'overview' | 'room';
  ruler: boolean;
  /** A tap places a note (setPlacing). */
  placing: boolean;
  underlays: { floorAvailable: boolean; elevationAvailable: boolean; floor: boolean; elevation: boolean; floorOpacity: number; elevationOpacity: number };
}

export interface PlanData {
  levelId: string;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  walls: Ring[];
  rooms: { id: string; name: string; outdoor: boolean; rings: Ring[] }[];
}

export interface CameraInfo {
  position: Vec3;
  target: Vec3;
  /** Horizontal field of view, degrees. */
  hfov: number;
  mode: NavMode;
  projection: Projection;
}

/** What a tap places: the anchor of the face under it, or why there is none. */
export type PlaceResult = { anchor: Anchor; point: Vec3 } | { anchor: null; reason: NoAnchorReason; message: string };

/**
 * The ruler's measurement: its two ends, plan cm, each pinned as a note is, to the
 * anchor of a face it lies on, or not, and why.
 */
export interface Measurement {
  a: Vec3;
  b: Vec3;
  pins: [PlaceResult, PlaceResult];
}

/** A camera to come back to: eye and target in plan cm, z up; standing in a room or orbiting. */
export interface SavedView {
  eye: Vec3;
  target: Vec3;
  standing: boolean;
}

export interface ViewerEvents {
  /** The current room changed (null: none, the overview). */
  roomchange: string | null;
  /** The house was rebuilt (setHouse). */
  housechange: BuiltHouse;
  /** Room, level, ruler, placing or underlay settings changed. */
  statechange: ViewerState;
  /** A frame was drawn after the camera moved. */
  camerachange: CameraInfo;
  /** A tap in placing mode. */
  place: PlaceResult;
  /** The ruler shows a measurement, both ends picked; null once it goes (a new first end, the ruler off). */
  measure: Measurement | null;
  /** A note's tag was clicked or tapped: its id. */
  noteclick: string;
  /** The notes were resolved on the house (setNotes, setHouse): the ids of the lost ones. */
  noteslost: string[];
}

export interface Viewer {
  readonly canvas: HTMLCanvasElement;
  setHouse(house: House): void;
  rooms(): RoomInfo[];
  elements(): ElementInfo[];
  levels(): { id: string; name: string }[];
  currentRoom(): string | null;
  state(): ViewerState;
  /** Fly into a room, at eye height. `direction` is a plan direction to look along. */
  enterRoom(id: string, opts?: { animate?: boolean; direction?: Vec2 }): void;
  goHome(opts?: { animate?: boolean }): void;
  /** Level cut-away: show up to this level, its walls cut at the cut height. null: all. */
  setLevel(levelId: string | null, opts?: { animate?: boolean }): void;
  setCutHeight(cm: number): void;
  /**
   * Named viewpoints: overview; elev-bottom|top|left|right (the facade facing that edge
   * of the ground-floor drawing, orthographic); plan-<level> (that level cut away, from
   * above, orthographic); cut-<level> (the same, 3/4 view); room-<id>; inspect-<id>
   * (an element or room framed, with its dimensions); camera-x,y,z@x,y,z (eye and
   * target in plan cm, perspective).
   */
  setView(name: string): boolean;
  views(): string[];
  /** Frames an element or room in an overview camera. */
  frame(id: string, opts?: { animate?: boolean }): boolean;
  /** Shows the dimensions of an element or room (null: none). */
  showDimensions(id: string | null): void;
  setRuler(on: boolean): void;
  /** Shows a ruler measurement between two world points (ruler mode turns on). */
  measure(a: Vec3, b: Vec3): void;
  /** The measurement the ruler shows, or null. */
  measurement(): Measurement | null;
  /**
   * Placing mode: a tap or click gives the `place` event, the anchor of the face under
   * it, instead of walking, measuring or showing dimensions. Esc ends it.
   */
  setPlacing(on: boolean): void;
  /** What a tap at a canvas position (CSS px) would place. */
  anchorAt(x: number, y: number): PlaceResult;
  /**
   * The page's notes, drawn as tags, and its saved measurements, drawn between their
   * ends as the ruler draws; those whose anchor is lost, or either end, draw nothing.
   */
  setNotes(notes: NoteTag[]): void;
  /** Ids of the notes whose anchor the current house does not resolve. */
  lostNotes(): string[];
  /** Marks the opened note's tag (null: none). */
  setOpenNote(id: string | null): void;
  /** Where an anchor is on the current house (plan cm, absolute z), or null when lost. */
  anchorPoint(anchor: Anchor): Vec3 | null;
  /** The current camera, as a view to save. */
  currentView(): SavedView;
  /**
   * Flies to a saved view, in perspective, with no level cut away; standing, into the
   * room it stands in.
   */
  flyToView(view: SavedView, opts?: { animate?: boolean }): void;
  /** Flies to a view of an anchor's spot, from in front of its face; false when lost. */
  flyToAnchor(anchor: Anchor, opts?: { animate?: boolean }): boolean;
  /** Flies to a view of a saved measurement, both ends in sight; false when either is lost. */
  flyToMeasurement(near: Anchor, far: Anchor, opts?: { animate?: boolean }): boolean;
  setUnderlays(u: { floor?: boolean; elevation?: boolean; floorOpacity?: number; elevationOpacity?: number }): void;
  setGhostStrength(s: number): void;
  ghostStrength(): number;
  setFallAway(on: boolean): void;
  /** Plan of a level for the inset: wall footprints and rooms. */
  planData(levelId: string): PlanData | null;
  camera(): CameraInfo;
  /** The level the plan inset should show. */
  currentLevel(): string;
  /** Build warnings of the current house. */
  warnings(): string[];
  /** Canvas position (CSS px) of a world point (plan cm, absolute z), or null behind the camera. */
  toScreen(p: Vec3): Vec2 | null;
  on<K extends keyof ViewerEvents>(event: K, fn: (value: ViewerEvents[K]) => void): () => void;
  /** Resolves once a frame has been drawn with nothing animating (and underlays loaded). */
  idle(): Promise<void>;
  dispose(): void;
}

const OVERVIEW_FOV = 40;
/** How far a view of a note's spot stands from it, cm; from below a ceiling, less. */
const SPOT_DISTANCE = 300;
const SPOT_DISTANCE_BELOW = 200;
const NO_ANCHOR: Record<NoAnchorReason, string> = {
  nothing: 'Nothing here to place a note on',
  stair: 'A stair takes no note',
  floor: 'This floor is generated, not part of the house file: it takes no note',
  edge: 'Only the face of a wall, door, window, floor, ceiling or roof takes a note, not its edge or top',
};
const HOME_AZIMUTH = THREE.MathUtils.degToRad(-115);
const HOME_ELEVATION = THREE.MathUtils.degToRad(28);

export function createViewer(container: HTMLElement, initial: House, options: ViewerOptions = {}): Viewer {
  configureWorldAxes();
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, options.maxPixelRatio ?? 2));
  renderer.localClippingEnabled = true;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);
  const overlay = new Overlay(container);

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
  let cutHeight = options.cutHeight ?? 120;
  const roomHidesAbove = options.roomHidesAbove ?? false;
  let levelCut: number | null = null;
  let sectioned = false;
  let currentRoom: string | null = null;

  let house = initial;
  let built = buildHouse(house);
  let model = new HouseModel(built, materials);
  scene.add(model.root);
  let ground = makeGround(built);
  scene.add(ground);
  let section: THREE.Group | null = null;
  let sectionKey = '';

  let dirty = true;
  const raycaster = new THREE.Raycaster();
  const ndc = (x: number, y: number) =>
    new THREE.Vector2((x / Math.max(1, container.clientWidth)) * 2 - 1, -(y / Math.max(1, container.clientHeight)) * 2 + 1);

  const nav = new Navigator(renderer.domElement, {
    pick: (x, y) => pickSolid(x, y)?.point.clone() ?? null,
    onChange: () => {
      dirty = true;
    },
    onDoubleTap: (x, y) => {
      if (ruler.active || placing) return;
      const id = pickRoom(x, y);
      if (id) {
        const f = nav.forward();
        enterRoom(id, { direction: [f.x, f.y] });
      }
    },
    onTap: (x, y, pointerType) => onTap(x, y, pointerType),
    onHover: (x, y) => {
      pendingHover = [x, y];
      dirty = true;
    },
    onLeave: () => {
      pendingHover = null;
      ruler.leave();
      walker.hideMarker();
      if (dimsFromHover) dims.show(null);
      setCursor('');
    },
  });

  const ctx: ViewerCtx = {
    container,
    overlay,
    scene,
    nav,
    materials,
    built: () => built,
    model: () => model,
    invalidate: () => {
      dirty = true;
    },
    raycaster: (x, y) => {
      const rc = new THREE.Raycaster();
      rc.setFromCamera(ndc(x, y), nav.camera);
      return rc;
    },
  };
  const dims = new Dimensions(ctx);
  let measured: Measurement | null = null;
  const ruler = new Ruler(ctx, () => {
    const ends = ruler.ends();
    measured = ends && { a: vec(ends[0].point), b: vec(ends[1].point), pins: [pin(ends[0]), pin(ends[1])] };
    emit('measure', measured);
  });
  const walker = new Walker(ctx, { moved: () => trackRoom(), enabled: () => nav.mode === 'look' && !ruler.active });
  const underlays = new Underlays(ctx, options.assetUrl);
  underlays.rebuild(house);
  const notes = new Notes(ctx);
  let placing = false;
  let pendingHover: [number, number] | null = null;
  let dimsFromHover = false;
  const setCursor = (c: string) => {
    if (renderer.domElement.style.cursor !== c) renderer.domElement.style.cursor = c;
  };
  setSceneBounds();

  const listeners = new Map<keyof ViewerEvents, Set<(v: unknown) => void>>();
  const emit = <K extends keyof ViewerEvents>(k: K, v: ViewerEvents[K]) => {
    for (const fn of listeners.get(k) ?? []) fn(v);
  };
  const stateChanged = () => {
    dirty = true;
    refreshLabels();
    emit('statechange', getState());
  };
  const setCurrentRoom = (id: string | null) => {
    if (id === currentRoom) return;
    currentRoom = id;
    dirty = true;
    emit('roomchange', id);
  };

  function getState(): ViewerState {
    const av = underlays.available(house);
    const lv = levelCut === null ? null : built.levels[levelCut]?.id ?? null;
    return {
      room: currentRoom,
      level: lv,
      sectioned: sectioned && levelCut !== null && currentRoom === null,
      mode: currentRoom ? 'room' : 'overview',
      ruler: ruler.active,
      placing,
      underlays: {
        floorAvailable: av.floor,
        elevationAvailable: av.elevation,
        floor: underlays.floorOn,
        elevation: underlays.elevationOn,
        floorOpacity: underlays.floorOpacity,
        elevationOpacity: underlays.elevationOpacity,
      },
    };
  }

  // --- picking -------------------------------------------------------------------------

  /** The cut-away's cut plane, when walls are sectioned. */
  function clipZ(): number | null {
    return sectioned && levelCut !== null && currentRoom === null ? built.levels[levelCut].elevation + cutHeight : null;
  }

  /** Drops hits on parts the cut-away has clipped off. */
  function unclipped(hits: THREE.Intersection[]): THREE.Intersection[] {
    const z = clipZ();
    return z === null ? hits : hits.filter((h) => h.point.z <= z + 0.5);
  }

  function pickSolid(x: number, y: number): THREE.Intersection | null {
    raycaster.setFromCamera(ndc(x, y), nav.camera);
    const meshes = model.solidMeshes();
    if (section) section.traverse((o) => o instanceof THREE.Mesh && meshes.push(o));
    return unclipped(raycaster.intersectObjects(meshes, false))[0] ?? null;
  }

  /** What the pointer is on, for dimensions: a wall, an opening or a room's floor. */
  function hoverTarget(x: number, y: number): DimTarget | null {
    raycaster.setFromCamera(ndc(x, y), nav.camera);
    const hits = unclipped(raycaster.intersectObjects(model.visibleMeshes(true), false));
    let hit: THREE.Intersection | null = null;
    for (const h of hits) {
      const v = model.element(h.object);
      if (!v) continue;
      if (v.state === 'solid' || v.built.kind === 'opening') {
        hit = h;
        break;
      }
      if (!hit) hit = h;
    }
    if (!hit) return null;
    const v = model.element(hit.object)!;
    const normal = hit.face?.normal.clone() ?? new THREE.Vector3();
    switch (v.built.kind) {
      case 'wall':
        return { kind: 'element', id: v.built.id, normal, point: hit.point.clone() };
      case 'opening':
        return { kind: 'element', id: v.built.id, normal };
      case 'slab':
      case 'room-floor': {
        if (normal.z < 0.7) return null;
        const r = roomAt(hit.point, 45);
        return r ? { kind: 'room', id: r.room.id } : null;
      }
      default:
        return null;
    }
  }

  /** The room containing a point (indoor rooms first), floor within `tol` below it. */
  function roomAt(p: THREE.Vector3, tol: number): BuiltRoom | null {
    let best: BuiltRoom | null = null;
    for (const r of built.rooms) {
      if (Math.abs(p.z - r.floorZ) > tol && !(p.z >= r.floorZ && p.z <= r.ceilingZ)) continue;
      if (!pointInRings([p.x, p.y], r.rings)) continue;
      if (!best || (best.outdoor && !r.outdoor)) best = r;
    }
    return best;
  }

  /** The anchor of what is under a canvas position: what solid is hit first, else a ghost. */
  function anchorAt(x: number, y: number): PlaceResult {
    raycaster.setFromCamera(ndc(x, y), nav.camera);
    const meshes = model.visibleMeshes(true);
    if (section) section.traverse((o) => o instanceof THREE.Mesh && meshes.push(o));
    let hit: THREE.Intersection | null = null;
    for (const h of unclipped(raycaster.intersectObjects(meshes, false))) {
      const v = model.element(h.object);
      // Not an element: the face of the level cut.
      if (!v || v.state === 'solid') {
        hit = h;
        break;
      }
      if (!hit) hit = h;
    }
    const v = hit && model.element(hit.object);
    const none = (reason: NoAnchorReason): PlaceResult => ({ anchor: null, reason, message: NO_ANCHOR[reason] });
    if (!hit) return none('nothing');
    if (!v) return none('edge');
    const p = hit.point;
    const n = hit.face!.normal;
    const d = raycaster.ray.direction;
    const a = notes.anchors.fromHit(v.built.id, [p.x, p.y, p.z], [n.x, n.y, n.z], [d.x, d.y, d.z]);
    return typeof a === 'string' ? none(a) : { anchor: a, point: [p.x, p.y, p.z] };
  }

  /** A ruler end pinned as a note is: on a surface by the face hit, on a corner or an edge to a face it lies on. */
  function pin(s: Snap): PlaceResult {
    const p = vec(s.point);
    const a =
      s.element !== null && s.normal
        ? notes.anchors.fromHit(s.element, p, vec(s.normal), vec(s.dir))
        : notes.anchors.fromPoint(p, vec(s.dir), s.element);
    return typeof a === 'string' ? { anchor: null, reason: a, message: NO_ANCHOR[a] } : { anchor: a, point: p };
  }

  function setPlacing(on: boolean): void {
    if (on === placing) return;
    placing = on;
    if (on) {
      if (ruler.active) ruler.setActive(false);
      dims.show(null);
      walker.hideMarker();
    }
    setCursor(on ? 'crosshair' : '');
    stateChanged();
  }

  function onTap(x: number, y: number, pointerType: string): void {
    if (placing) {
      emit('place', anchorAt(x, y));
      return;
    }
    if (ruler.active) {
      ruler.tap(x, y);
      return;
    }
    const tag = notes.hit(x, y, () => pickSolid(x, y)?.distance ?? Infinity);
    if (tag !== null) {
      emit('noteclick', tag);
      return;
    }
    if (nav.mode === 'look' && walker.tap(x, y)) {
      dims.show(null);
      return;
    }
    // A tap does what hovering does; a tap on nothing clears it.
    const t = hoverTarget(x, y);
    dimsFromHover = pointerType === 'mouse';
    dims.show(t);
  }

  /** After walking: the room the camera now stands in becomes the current room. */
  function trackRoom(): void {
    if (nav.mode !== 'look') return;
    const feet = nav.position.clone();
    feet.z -= EYE_HEIGHT;
    const r = roomAt(feet, 60);
    if (r && r.room.id !== currentRoom) {
      setCurrentRoom(r.room.id);
      levelCut = r.levelIndex;
      sectioned = false;
      stateChanged();
    }
  }

  // --- states: solid, ghost, hidden -------------------------------------------------

  function occlusionFocus(): THREE.Vector3 | null {
    if (nav.projection === 'ortho' || clipZ() !== null) return null;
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
    if (currentRoom !== null && !roomHidesAbove) return false;
    if (e.kind === 'roof') return true;
    if (e.kind === 'slab') return e.bbox.max[2] > built.levels[levelCut].elevation + 50;
    return e.levelIndex > levelCut;
  }

  function refreshStates(animate: boolean): void {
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
      model.setState(v, st, animate);
    }
    for (const v of model.elements.values()) {
      if (v.built.kind !== 'opening') continue;
      const host = v.built.host ? states.get(v.built.host) : undefined;
      model.setState(v, cutHides(v.built) ? 'hidden' : host ?? 'solid', animate);
    }
    // The horizontal cut of the level cut-away.
    const z = clipZ();
    const key = z === null ? '' : `${levelCut}|${z}`;
    if (key !== sectionKey) {
      sectionKey = key;
      disposeGroup(section);
      section = null;
      materials.setClip(z === null ? null : [new THREE.Plane(new THREE.Vector3(0, 0, -1), z)]);
      if (z !== null) {
        section = buildSection(built, levelCut!, z - 0.05, materials);
        if (section) scene.add(section);
      }
    }
    const hidesAbove = levelCut !== null && (currentRoom === null || roomHidesAbove);
    const ul = hidesAbove ? levelCut : null;
    if (ul !== underlayCut) {
      underlayCut = ul;
      underlays.setLevelCut(ul);
    }
  }
  let underlayCut: number | null = null;

  // --- labels ----------------------------------------------------------------------------

  function refreshLabels(): void {
    overlay.clear('room:');
    const cur = currentRoom ? built.rooms.find((r) => r.room.id === currentRoom) : undefined;
    overlay.setCaption(cur ? cur.room.name : null);
    if (cur || levelCut === null) return;
    for (const r of built.rooms) {
      if (r.levelIndex !== levelCut) continue;
      const a = r.interior ?? centroid(r.rings[0]);
      const b = bounds(r.rings);
      // Bigger rooms win when labels collide; outdoor areas give way to rooms.
      const size = Math.min(99, Math.sqrt((b.maxX - b.minX) * (b.maxY - b.minY)) / 20) * (r.outdoor ? 0.5 : 1);
      overlay.set(`room:${r.room.id}`, 'hv-room', escapeHtml(r.room.name), new THREE.Vector3(a[0], a[1], r.floorZ + 2), { priority: size });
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
    const solid = unclipped(raycaster.intersectObjects(model.solidMeshes(), false))[0];
    const ts = solid ? solid.distance : Infinity;
    const hidesAbove = levelCut !== null && (currentRoom === null || roomHidesAbove);
    const visible = [...model.rooms.values()].filter((r) => !hidesAbove || r.built.levelIndex <= levelCut!);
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
    // The cut-away follows the room's level, uncut, so the inside looks normal.
    levelCut = rv.built.levelIndex;
    sectioned = false;
    dims.show(null);
    setCurrentRoom(id);
    if (opts.animate === false) nav.setPose(pose, 'look');
    else nav.flyTo(pose, 'look');
    stateChanged();
  }

  function goHome(opts: { animate?: boolean } = {}): void {
    setCurrentRoom(null);
    levelCut = null;
    sectioned = false;
    dims.show(null);
    const pose = homePose();
    if (opts.animate === false || nav.projection === 'ortho') nav.setPose(pose, 'orbit');
    else nav.flyTo(pose, 'orbit');
    stateChanged();
  }

  function setLevel(levelId: string | null, opts: { animate?: boolean } = {}): void {
    if (levelId === null) {
      levelCut = null;
      sectioned = false;
      stateChanged();
      return;
    }
    const li = built.levels.findIndex((l) => l.id === levelId);
    if (li < 0) return;
    const wasRoom = currentRoom !== null;
    setCurrentRoom(null);
    levelCut = li;
    sectioned = true;
    dims.show(null);
    const pose = levelPose(li);
    if (opts.animate === false || nav.projection === 'ortho' || (!wasRoom && nav.mode === 'orbit' && nav.target.distanceTo(pose.target) < 1)) nav.setPose(pose, 'orbit');
    else nav.flyTo(pose, 'orbit');
    stateChanged();
  }

  // --- viewpoints ------------------------------------------------------------------

  /** Distance at which a box fits a camera looking along -w. */
  function fitDistance(min: Vec3, max: Vec3, c: THREE.Vector3, w: THREE.Vector3, fov = OVERVIEW_FOV, margin = 0.88): number {
    const r = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 0, 1), w);
    if (r.lengthSq() < 1e-6) r.set(1, 0, 0);
    r.normalize();
    const u = new THREE.Vector3().crossVectors(w, r);
    const tv = Math.tan(THREE.MathUtils.degToRad(fov) / 2) * margin;
    const th = tv * nav.aspect;
    let dist = 0;
    for (const x of [min[0], max[0]])
      for (const y of [min[1], max[1]])
        for (const z of [min[2], max[2]]) {
          const o = new THREE.Vector3(x, y, z).sub(c);
          const dz = o.dot(w);
          dist = Math.max(dist, dz + Math.abs(o.dot(r)) / th, dz + Math.abs(o.dot(u)) / tv);
        }
    return dist;
  }

  function dirFrom(azimuth: number, elevation: number): THREE.Vector3 {
    return new THREE.Vector3(Math.cos(elevation) * Math.cos(azimuth), Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation));
  }

  function homePose(): Pose {
    const b = built.bbox;
    const c = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
    const w = dirFrom(HOME_AZIMUTH, HOME_ELEVATION);
    return { position: c.clone().addScaledVector(w, Math.max(fitDistance(b.min, b.max, c, w), 300)), target: c, fov: OVERVIEW_FOV };
  }

  function levelBounds(li: number): { min: Vec3; max: Vec3 } {
    const rs = built.sections[li]?.walls.flatMap((w) => flatRings(w.regions)) ?? [];
    for (const r of built.rooms) if (r.levelIndex === li) rs.push(...r.rings);
    const z = built.levels[li].elevation;
    if (rs.length === 0) return { min: [built.bbox.min[0], built.bbox.min[1], z], max: [built.bbox.max[0], built.bbox.max[1], z + cutHeight] };
    const b = bounds(rs);
    return { min: [b.minX, b.minY, z], max: [b.maxX, b.maxY, z + cutHeight] };
  }

  /** A 3/4 view down onto a level, keeping the current compass direction. */
  function levelPose(li: number): Pose {
    const { min, max } = levelBounds(li);
    const c = new THREE.Vector3((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]);
    const off = new THREE.Vector3().subVectors(nav.position, nav.target);
    const az = nav.mode === 'orbit' && Math.hypot(off.x, off.y) > 1 ? Math.atan2(off.y, off.x) : HOME_AZIMUTH;
    const w = dirFrom(az, THREE.MathUtils.degToRad(52));
    return { position: c.clone().addScaledVector(w, fitDistance(min, max, c, w)), target: c, fov: OVERVIEW_FOV };
  }

  function drawingPose(view: 'bottom' | 'top' | 'left' | 'right' | 'plan', li?: number): Pose {
    const b = li === undefined ? built.bbox : levelBounds(li);
    const c = new THREE.Vector3((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, li === undefined ? (b.min[2] + b.max[2]) / 2 : b.min[2]);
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
        return at(0, -Math.cos(THREE.MathUtils.degToRad(89.5)), Math.sin(THREE.MathUtils.degToRad(89.5)), 1.05 * fit(ex, ey));
    }
  }

  /** An overview camera on an element (from its outer side) or a room (from above). */
  function framePose(id: string): { pose: Pose; level: number | null } | null {
    const r = built.rooms.find((x) => x.room.id === id);
    if (r) {
      const b = bounds(r.rings);
      const min: Vec3 = [b.minX, b.minY, r.floorZ];
      const max: Vec3 = [b.maxX, b.maxY, r.floorZ + cutHeight];
      const c = new THREE.Vector3((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, r.floorZ);
      const w = dirFrom(HOME_AZIMUTH, THREE.MathUtils.degToRad(55));
      return { pose: { position: c.clone().addScaledVector(w, fitDistance(min, max, c, w, OVERVIEW_FOV, 0.6)), target: c, fov: OVERVIEW_FOV }, level: r.levelIndex };
    }
    const e = model.elements.get(id)?.built;
    if (!e) return null;
    const c = new THREE.Vector3((e.bbox.min[0] + e.bbox.max[0]) / 2, (e.bbox.min[1] + e.bbox.max[1]) / 2, (e.bbox.min[2] + e.bbox.max[2]) / 2);
    const wall = e.wall ?? (e.host ? model.elements.get(e.host)?.built.wall : undefined);
    let w: THREE.Vector3;
    if (wall) {
      // Exterior walls from outside; interior walls from the side facing the camera.
      const n = new THREE.Vector3(wall.nrm[0], wall.nrm[1], 0);
      const ref = wall.kind === 'exterior' ? nav.sceneCenter : nav.position;
      let side = Math.sign(new THREE.Vector3().subVectors(c, ref).dot(n)) || 1;
      if (wall.kind !== 'exterior') side = -side;
      w = n.multiplyScalar(side).setZ(0.25).normalize();
    } else w = dirFrom(HOME_AZIMUTH, HOME_ELEVATION);
    const pad = e.kind === 'opening' ? 80 : 60;
    const min: Vec3 = [e.bbox.min[0] - pad, e.bbox.min[1] - pad, e.bbox.min[2] - pad];
    const max: Vec3 = [e.bbox.max[0] + pad, e.bbox.max[1] + pad, e.bbox.max[2] + pad];
    return { pose: { position: c.clone().addScaledVector(w, fitDistance(min, max, c, w)), target: c, fov: OVERVIEW_FOV }, level: null };
  }

  function frame(id: string, opts: { animate?: boolean } = {}): boolean {
    const f = framePose(id);
    if (!f) return false;
    setCurrentRoom(null);
    levelCut = f.level;
    sectioned = f.level !== null;
    if (opts.animate === false) nav.setPose(f.pose, 'orbit');
    else nav.flyTo(f.pose, 'orbit');
    stateChanged();
    return true;
  }

  function showDimensions(id: string | null): void {
    dimsFromHover = false;
    if (id === null) return dims.show(null);
    if (built.rooms.some((r) => r.room.id === id)) dims.show({ kind: 'room', id });
    else dims.show({ kind: 'element', id });
  }

  function setView(name: string): boolean {
    const show = (pose: Pose, mode: NavMode, projection: Projection, cut: number | null, sect: boolean) => {
      levelCut = cut;
      sectioned = sect;
      dims.show(null);
      setCurrentRoom(null);
      nav.setPose(pose, mode, projection);
      stateChanged();
    };
    const level = (id: string) => built.levels.findIndex((l) => l.id === id);
    if (name === 'overview' || name === 'home') {
      show(homePose(), 'orbit', 'perspective', null, false);
      return true;
    }
    const elev = /^elev-(bottom|top|left|right)$/.exec(name);
    if (elev) {
      show(drawingPose(elev[1] as 'bottom'), 'orbit', 'ortho', null, false);
      return true;
    }
    const plan = /^(?:plan|top)-(.+)$/.exec(name);
    if (plan) {
      const li = level(plan[1]);
      if (li < 0) return false;
      show(drawingPose('plan', li), 'orbit', 'ortho', li, true);
      return true;
    }
    const cut = /^cut-(.+)$/.exec(name);
    if (cut) {
      const li = level(cut[1]);
      if (li < 0) return false;
      levelCut = li;
      show(levelPose(li), 'orbit', 'perspective', li, true);
      return true;
    }
    const room = /^room-(.+)$/.exec(name);
    if (room) {
      if (!model.rooms.has(room[1])) return false;
      nav.projection = 'perspective';
      enterRoom(room[1], { animate: false });
      return true;
    }
    const inspect = /^inspect-(.+)$/.exec(name);
    if (inspect) {
      if (!frame(inspect[1], { animate: false })) return false;
      showDimensions(inspect[1]);
      return true;
    }
    // camera-x,y,z@x,y,z: a free perspective close-up, eye and target in plan cm (z up).
    const cam = /^camera-(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)@(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)$/.exec(name);
    if (cam) {
      const n = cam.slice(1).map(Number);
      show({ position: toWorld(n[0], n[1], n[2]), target: toWorld(n[3], n[4], n[5]), fov: OVERVIEW_FOV }, 'orbit', 'perspective', null, false);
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
      ...built.levels.map((l) => `plan-${l.id}`),
      ...built.levels.map((l) => `cut-${l.id}`),
      ...built.rooms.map((r) => `room-${r.room.id}`),
    ];
  }

  // --- plan inset data ------------------------------------------------------------------

  function planData(levelId: string): PlanData | null {
    const li = built.levels.findIndex((l) => l.id === levelId);
    if (li < 0) return null;
    const walls = flatRings(union(built.sections[li]?.walls.flatMap((w) => flatRings(w.regions)) ?? []));
    const rooms = built.rooms.filter((r) => r.levelIndex === li).map((r) => ({ id: r.room.id, name: r.room.name, outdoor: r.outdoor, rings: r.rings }));
    const all = [...walls, ...rooms.flatMap((r) => r.rings)];
    const b = all.length ? bounds(all) : { minX: built.bbox.min[0], minY: built.bbox.min[1], maxX: built.bbox.max[0], maxY: built.bbox.max[1] };
    return { levelId, bounds: b, walls, rooms };
  }

  // --- saved views -------------------------------------------------------------------

  function currentView(): SavedView {
    const t = nav.target;
    let e = nav.position;
    if (nav.projection === 'ortho') {
      // A drawing's camera stands far back: the same line of sight, at the distance
      // that frames the same in perspective.
      const d = nav.orthoHalfHeight / Math.tan(THREE.MathUtils.degToRad(nav.perspective.fov) / 2);
      e = t.clone().addScaledVector(nav.forward(), -d);
    }
    return { eye: [e.x, e.y, e.z], target: [t.x, t.y, t.z], standing: nav.mode === 'look' };
  }

  function flyTo(pose: Pose, mode: NavMode, room: BuiltRoom | null, animate: boolean): void {
    dims.show(null);
    sectioned = false;
    levelCut = room ? room.levelIndex : null;
    setCurrentRoom(room ? room.room.id : null);
    if (animate) nav.flyTo(pose, mode);
    else nav.setPose(pose, mode);
    stateChanged();
  }

  function flyToView(view: SavedView, opts: { animate?: boolean } = {}): void {
    const eye = toWorld(...view.eye);
    const target = toWorld(...view.target);
    if (!view.standing) return flyTo({ position: eye, target, fov: OVERVIEW_FOV }, 'orbit', null, opts.animate !== false);
    const feet = eye.clone();
    feet.z -= EYE_HEIGHT;
    flyTo({ position: eye, target, fov: lookFov() }, 'look', roomAt(feet, 60), opts.animate !== false);
  }

  function flyToAnchor(anchor: Anchor, opts: { animate?: boolean } = {}): boolean {
    const s = notes.anchors.resolve(anchor);
    if (!s) return false;
    const p = toWorld(...s.point);
    const n = new THREE.Vector3(...s.normal);
    let w: THREE.Vector3;
    if (Math.abs(n.z) < 0.9) w = n.clone().setZ(n.z + 0.3).normalize();
    else {
      // A floor or a ceiling: at a slant, from the side the camera is on.
      const side = new THREE.Vector3(nav.position.x - p.x, nav.position.y - p.y, 0);
      if (side.lengthSq() < 1) side.copy(dirFrom(HOME_AZIMUTH, 0));
      w = side.normalize().multiplyScalar(0.8).add(n).normalize();
    }
    const eye = p.clone().addScaledVector(w, n.z < -0.3 ? SPOT_DISTANCE_BELOW : SPOT_DISTANCE);
    flyTo({ position: eye, target: p, fov: OVERVIEW_FOV }, 'orbit', null, opts.animate !== false);
    return true;
  }

  function flyToMeasurement(near: Anchor, far: Anchor, opts: { animate?: boolean } = {}): boolean {
    const a = notes.anchors.resolve(near);
    const b = notes.anchors.resolve(far);
    if (!a || !b) return false;
    const pa = toWorld(...a.point);
    const pb = toWorld(...b.point);
    const mid = pa.clone().add(pb).multiplyScalar(0.5);
    // From where both faces are seen; ends on opposite faces (floor and ceiling), from the camera's side.
    const w = new THREE.Vector3(...a.normal).add(new THREE.Vector3(...b.normal));
    if (w.lengthSq() < 0.25) w.set(nav.position.x - mid.x, nav.position.y - mid.y, 0);
    if (w.lengthSq() < 1e-6) w.copy(dirFrom(HOME_AZIMUTH, 0));
    w.normalize();
    if (Math.abs(w.z) < 0.9) w.setZ(w.z + 0.3).normalize();
    const fit = (0.65 * pa.distanceTo(pb)) / Math.tan(THREE.MathUtils.degToRad(OVERVIEW_FOV) / 2);
    const eye = mid.clone().addScaledVector(w, Math.max(SPOT_DISTANCE, fit));
    flyTo({ position: eye, target: mid, fov: OVERVIEW_FOV }, 'orbit', null, opts.animate !== false);
    return true;
  }

  function cameraInfo(): CameraInfo {
    const p = nav.position;
    const t = nav.target;
    const v = THREE.MathUtils.degToRad(nav.perspective.fov);
    return {
      position: [p.x, p.y, p.z],
      target: [t.x, t.y, t.z],
      hfov: THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(v / 2) * nav.aspect)),
      mode: nav.mode,
      projection: nav.projection,
    };
  }

  function currentLevel(): string {
    if (levelCut !== null) return built.levels[levelCut].id;
    const z = nav.mode === 'look' ? nav.position.z - EYE_HEIGHT : nav.target.z;
    let li = 0;
    built.levels.forEach((l, i) => {
      if (l.elevation <= z + 50) li = i;
    });
    return built.levels[li]?.id ?? '';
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
    const keepDims = dims.current();
    dims.show(null);
    model.dispose();
    scene.remove(ground);
    disposeGround(ground);
    disposeGroup(section);
    section = null;
    sectionKey = '';
    house = h;
    built = next;
    model = new HouseModel(built, materials);
    scene.add(model.root);
    ground = makeGround(built);
    scene.add(ground);
    underlays.rebuild(house);
    underlayCut = null;
    if (levelCut !== null && levelCut >= built.levels.length) levelCut = null;
    if (currentRoom && !model.rooms.has(currentRoom)) setCurrentRoom(null);
    setSceneBounds();
    refreshStates(false);
    if (keepDims) {
      const [kind, id] = keepDims.split(':') as ['room' | 'element', string];
      if (kind === 'room' ? model.rooms.has(id) : model.elements.has(id)) dims.show({ kind, id });
    }
    notes.rebuild();
    stateChanged();
    emit('housechange', built);
    emit('noteslost', notes.lost());
  }

  // --- loop ---------------------------------------------------------------------------

  let idleWaiters: (() => void)[] = [];
  let raf = 0;
  let last = performance.now();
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

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    if (placing) setPlacing(false);
    else if (ruler.active) {
      ruler.setActive(false);
      stateChanged();
    } else dims.show(null);
  };
  window.addEventListener('keydown', onKey);

  let firstFrame = true;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = Math.min(100, now - last);
    last = now;
    const flying = nav.update(now);
    const walking = walker.update(dt);
    if (pendingHover) {
      const [x, y] = pendingHover;
      pendingHover = null;
      if (ruler.active) ruler.move(x, y);
      else if (!placing) {
        walker.hover(x, y);
        dimsFromHover = true;
        dims.show(hoverTarget(x, y));
        setCursor(notes.hit(x, y, () => pickSolid(x, y)?.distance ?? Infinity) === null ? '' : 'pointer');
      }
    }
    if (!dirty && !flying && !walking && !model.update(0)) {
      // The last frame drew a settled scene (a flight's final frame, say): idle now.
      if (idleWaiters.length && !nav.flying) settle();
      return;
    }
    dirty = false;
    refreshStates(!firstFrame);
    firstFrame = false;
    const fading = model.update(dt);
    notes.update(clipZ());
    renderer.render(scene, nav.camera);
    overlay.update(nav.camera, container.clientWidth, container.clientHeight);
    emit('camerachange', cameraInfo());
    if (fading) dirty = true;
    if (!flying && !walking && !fading && !nav.flying && idleWaiters.length) settle();
  };
  const settle = () => {
    const w = idleWaiters;
    idleWaiters = [];
    for (const fn of w) fn();
  };
  goHome({ animate: false });
  raf = requestAnimationFrame(loop);

  const api: Viewer & { __internals: () => unknown } = {
    /** For debugging and tests only. */
    __internals: () => ({ house, model, nav, built, dims, ruler, walker, renderer, underlays, notes, states: () => [...model.elements.values()].map((v) => [v.built.id, v.state]) }),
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
    elements: () =>
      built.elements.map((e) => ({
        id: e.id,
        kind: e.kind,
        name: e.name,
        levelId: built.levels[e.levelIndex]?.id ?? null,
        length: e.wall?.len,
        exterior: e.wall ? e.wall.kind === 'exterior' : undefined,
        type: e.opening?.type,
        panels: e.opening?.panels,
      })),
    levels: () => built.levels.map((l) => ({ id: l.id, name: l.name })),
    currentRoom: () => currentRoom,
    state: getState,
    enterRoom,
    goHome,
    setLevel,
    setCutHeight(cm: number) {
      cutHeight = THREE.MathUtils.clamp(cm, 20, 400);
      dirty = true;
    },
    setView,
    views,
    frame,
    showDimensions,
    setRuler(on: boolean) {
      if (on === ruler.active) return;
      ruler.setActive(on);
      if (on) {
        placing = false;
        setCursor('');
        dims.show(null);
        walker.hideMarker();
      }
      stateChanged();
    },
    measure(a: Vec3, b: Vec3) {
      if (!ruler.active) {
        ruler.setActive(true);
        placing = false;
        setCursor('');
        dims.show(null);
      }
      ruler.set(toWorld(...a), toWorld(...b));
      stateChanged();
    },
    measurement: () => measured,
    setPlacing,
    anchorAt,
    setNotes(list: NoteTag[]) {
      notes.set(list);
      emit('noteslost', notes.lost());
    },
    lostNotes: () => notes.lost(),
    setOpenNote: (id: string | null) => notes.setOpen(id),
    anchorPoint: (anchor: Anchor) => notes.anchors.resolve(anchor)?.point ?? null,
    currentView,
    flyToView,
    flyToAnchor,
    flyToMeasurement,
    setUnderlays(u) {
      if (u.floor !== undefined || u.floorOpacity !== undefined) underlays.setFloor(u.floor ?? underlays.floorOn, u.floorOpacity);
      if (u.elevation !== undefined || u.elevationOpacity !== undefined) underlays.setElevation(u.elevation ?? underlays.elevationOn, u.elevationOpacity);
      stateChanged();
    },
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
    planData,
    camera: cameraInfo,
    currentLevel,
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
    async idle() {
      await underlays.ready(house);
      dirty = true;
      return new Promise<void>((resolve) => idleWaiters.push(resolve));
    },
    dispose() {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      ro.disconnect();
      nav.dispose();
      dims.dispose();
      ruler.dispose();
      walker.dispose();
      underlays.dispose();
      notes.dispose();
      disposeGroup(section);
      model.dispose();
      disposeGround(ground);
      materials.dispose();
      overlay.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
  return api;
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

function vec(v: THREE.Vector3): Vec3 {
  return [v.x, v.y, v.z];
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
