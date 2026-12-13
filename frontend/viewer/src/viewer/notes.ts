/**
 * The page's notes, drawn as tags: a round marker in its layer's colour that stands a
 * little off its face, always faces the camera and keeps its size on screen. Solid
 * surfaces in front hide it, ghosts do not; it hides with what it is on (a level the
 * cut-away hides, the part above the cut). The opened note's tag is larger and ringed.
 * A saved measurement is drawn as the ruler draws one, in its layer's colour: a line
 * between its ends, a dot on each and its length on the house as it now is, whose
 * label is its tag.
 */
import * as THREE from 'three';
import { Anchors, type Anchor, type AnchorSpot } from './anchors';
import type { ViewerCtx } from './context';
import { cm } from './overlay';

export interface NoteTag {
  id: string;
  /** A saved measurement's near end. */
  anchor: Anchor;
  /** A saved measurement's far end; none on any other note. */
  farEnd?: Anchor;
  /** The layer's colour, `#rrggbb`. */
  colour: string;
}

interface Tag {
  note: NoteTag;
  spot: AnchorSpot | null;
  far: AnchorSpot | null;
  /** The tag, or a saved measurement's length label. */
  sprite: THREE.Sprite;
  /** A saved measurement: the line between its ends, a dot on each, and the label's size, CSS px. */
  line: THREE.Line | null;
  dots: THREE.Sprite[];
  label: { w: number; h: number };
}

/** Diameter on screen, CSS px. */
const TAG_PX = 22;
const OPEN_PX = 36;
const DOT_PX = 12;
const DOT_OPEN_PX = 16;
/** How far the tag stands off its face, cm. */
const LIFT = 4;

export class Notes {
  /** The anchors of the current house. */
  anchors: Anchors;
  private tags: Tag[] = [];
  private open: string | null = null;
  private readonly group = new THREE.Group();
  private readonly materials = new Map<string, THREE.SpriteMaterial>();
  private readonly labels = new Map<string, { material: THREE.SpriteMaterial; w: number; h: number }>();
  private readonly lines = new Map<string, THREE.LineBasicMaterial>();

  constructor(private readonly ctx: ViewerCtx) {
    this.group.name = 'notes';
    ctx.scene.add(this.group);
    this.anchors = new Anchors(ctx.built());
  }

  set(notes: NoteTag[]): void {
    for (const t of this.tags) {
      for (const o of [t.sprite, ...t.dots]) o.removeFromParent();
      t.line?.removeFromParent();
      t.line?.geometry.dispose();
    }
    this.tags = notes.map((note) => {
      // Shown by update(), once it stands where it belongs.
      const sprite = this.add(new THREE.Sprite(), `note:${note.id}`);
      if (!note.farEnd) return { note, spot: null, far: null, sprite, line: null, dots: [], label: { w: 0, h: 0 } };
      const line = this.add(new THREE.Line(new THREE.BufferGeometry(), this.lineMaterial(note.colour)), `note:${note.id}:line`);
      const dots = [this.add(new THREE.Sprite(), `note:${note.id}:near`), this.add(new THREE.Sprite(), `note:${note.id}:far`)];
      return { note, spot: null, far: null, sprite, line, dots, label: { w: 0, h: 0 } };
    });
    this.rebuild();
  }

  private add<T extends THREE.Object3D>(o: T, name: string): T {
    o.name = name;
    o.visible = false;
    this.group.add(o);
    return o;
  }

  /** Resolves every note again, on the current house. */
  rebuild(): void {
    this.anchors = new Anchors(this.ctx.built());
    for (const t of this.tags) {
      t.spot = this.anchors.resolve(t.note.anchor);
      if (t.note.farEnd) {
        t.far = this.anchors.resolve(t.note.farEnd);
        t.line!.geometry.dispose();
        t.line!.geometry = new THREE.BufferGeometry().setFromPoints(t.spot && t.far ? [lifted(t.spot), lifted(t.far)] : []);
      }
      this.style(t);
    }
    this.ctx.invalidate();
  }

  lost(): string[] {
    return this.tags.filter((t) => !t.spot || (t.note.farEnd && !t.far)).map((t) => t.note.id);
  }

  setOpen(id: string | null): void {
    this.open = id;
    for (const t of this.tags) this.style(t);
    this.ctx.invalidate();
  }

  /** Before each frame: which tags show, their size and where they stand. */
  update(clipZ: number | null): void {
    const cam = this.ctx.nav.camera;
    const h = Math.max(1, this.ctx.container.clientHeight);
    const persp = cam instanceof THREE.PerspectiveCamera;
    // World size of one CSS pixel: per unit of depth in perspective, flat in ortho.
    const px = persp ? (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / h : (2 * (cam as THREE.OrthographicCamera).top) / h;
    const eye = cam.getWorldPosition(new THREE.Vector3());
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    const model = this.ctx.model();
    const on = (a: Anchor, s: AnchorSpot | null): s is AnchorSpot =>
      !!s && model.elements.get(a.element)?.state !== 'hidden' && !(clipZ !== null && s.point[2] > clipZ + 0.5);
    // A sprite facing the camera would cut into its face at a slant: brought towards
    // the camera by half its height, it stays on the same spot on screen.
    const stand = (sprite: THREE.Sprite, p: THREE.Vector3, w: number, h: number) => {
      const size = h * px;
      sprite.scale.set(w * px, size, 1);
      if (persp) {
        const v = p.clone().sub(eye);
        const d = v.length();
        p.copy(eye).addScaledVector(v, 1 - Math.min((size * d) / 2, d / 2) / d);
      } else p.addScaledVector(fwd, -size / 2);
      sprite.position.copy(p);
    };
    for (const t of this.tags) {
      const open = t.note.id === this.open;
      if (t.note.farEnd) {
        const shown = on(t.note.anchor, t.spot) && on(t.note.farEnd, t.far);
        for (const o of [t.sprite, t.line!, ...t.dots]) o.visible = shown;
        if (!shown) continue;
        const ends = [lifted(t.spot!), lifted(t.far!)];
        const dot = open ? DOT_OPEN_PX : DOT_PX;
        t.dots.forEach((d, i) => stand(d, ends[i].clone(), dot, dot));
        stand(t.sprite, ends[0].clone().add(ends[1]).multiplyScalar(0.5), t.label.w, t.label.h);
        continue;
      }
      const shown = on(t.note.anchor, t.spot);
      t.sprite.visible = shown;
      if (!shown) continue;
      const size = open ? OPEN_PX : TAG_PX;
      stand(t.sprite, lifted(t.spot!), size, size);
    }
  }

  /**
   * The note whose tag is at a canvas position (CSS px), or null; `solid` is the
   * distance to the solid surface there, which hides a tag behind it.
   */
  hit(x: number, y: number, solid: () => number): string | null {
    const cam = this.ctx.nav.camera;
    const w = this.ctx.container.clientWidth;
    const h = this.ctx.container.clientHeight;
    // What can be clicked: a tag, or a measurement's label and its dots; each with its reach, CSS px.
    const targets: { tag: Tag; sprite: THREE.Sprite; rx: number; ry: number }[] = [];
    for (const t of this.tags) {
      if (!t.sprite.visible) continue;
      const open = t.note.id === this.open;
      if (t.note.farEnd) {
        targets.push({ tag: t, sprite: t.sprite, rx: t.label.w / 2 + 2, ry: t.label.h / 2 + 2 });
        const r = (open ? DOT_OPEN_PX : DOT_PX) / 2 + 3;
        for (const d of t.dots) targets.push({ tag: t, sprite: d, rx: r, ry: r });
      } else {
        const r = (open ? OPEN_PX : TAG_PX) / 2 + 2;
        targets.push({ tag: t, sprite: t.sprite, rx: r, ry: r });
      }
    }
    let best: { tag: Tag; d: number; at: THREE.Vector3 } | null = null;
    for (const { tag, sprite, rx, ry } of targets) {
      const v = sprite.position.clone().project(cam);
      const dx = ((v.x + 1) / 2) * w - x;
      const dy = ((1 - v.y) / 2) * h - y;
      const d = Math.hypot(dx, dy);
      const inside = rx === ry ? d <= rx : Math.abs(dx) <= rx && Math.abs(dy) <= ry;
      if (inside && (!best || d < best.d)) best = { tag, d, at: sprite.position };
    }
    if (!best) return null;
    const ray = this.ctx.raycaster(x, y).ray;
    return ray.origin.distanceTo(best.at) <= solid() + 1 ? best.tag.note.id : null;
  }

  private style(t: Tag): void {
    const open = t.note.id === this.open;
    const order = open ? 31 : 30;
    t.sprite.renderOrder = order;
    if (!t.note.farEnd) {
      t.sprite.material = this.material(t.note.colour, open);
      return;
    }
    const label = this.label(t.spot && t.far ? cm(dist(t.spot.point, t.far.point)) : '', t.note.colour, open);
    t.sprite.material = label.material;
    t.label = { w: label.w, h: label.h };
    for (const d of t.dots) {
      d.material = this.material(t.note.colour, open, true);
      d.renderOrder = order;
    }
    t.line!.renderOrder = order;
  }

  private material(colour: string, open: boolean, dot = false): THREE.SpriteMaterial {
    const key = `${colour}|${open}|${dot}`;
    let m = this.materials.get(key);
    if (!m) {
      m = sprite(dot ? dotTexture(colour) : tagTexture(colour, open));
      this.materials.set(key, m);
    }
    return m;
  }

  private label(text: string, colour: string, open: boolean): { material: THREE.SpriteMaterial; w: number; h: number } {
    const key = `${text}|${colour}|${open}`;
    let l = this.labels.get(key);
    if (!l) {
      const { texture, w, h } = labelTexture(text, colour, open);
      l = { material: sprite(texture), w, h };
      this.labels.set(key, l);
    }
    return l;
  }

  private lineMaterial(colour: string): THREE.LineBasicMaterial {
    let m = this.lines.get(colour);
    if (!m) {
      // Transparent, so it draws after the ghosts, over them, as the tags do.
      m = new THREE.LineBasicMaterial({ color: colour, transparent: true, depthWrite: false });
      this.lines.set(colour, m);
    }
    return m;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const t of this.tags) t.line?.geometry.dispose();
    for (const m of [...this.materials.values(), ...[...this.labels.values()].map((l) => l.material)]) {
      m.map?.dispose();
      m.dispose();
    }
    for (const m of this.lines.values()) m.dispose();
  }
}

/** Where a tag or a measurement's end stands: off its face, on the anchor's side. */
function lifted(s: AnchorSpot): THREE.Vector3 {
  return new THREE.Vector3(...s.point).addScaledVector(new THREE.Vector3(...s.normal), LIFT);
}

function dist(a: [number, number, number], b: [number, number, number]): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function sprite(map: THREE.Texture): THREE.SpriteMaterial {
  return new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, sizeAttenuation: false });
}

/** A disc in the colour with a white rim; the opened one inside a ring of the colour. */
function tagTexture(colour: string, open: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const g = canvas.getContext('2d')!;
  const c = 48;
  const disc = (r: number, fill: string) => {
    g.beginPath();
    g.arc(c, c, r, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
  };
  if (open) {
    g.globalAlpha = 0.35;
    disc(47, colour);
    g.globalAlpha = 1;
    disc(31, 'rgba(0,0,0,.35)');
    disc(30, '#fff');
    disc(24, colour);
  } else {
    disc(47, 'rgba(0,0,0,.35)');
    disc(45, '#fff');
    disc(35, colour);
  }
  disc(open ? 7 : 10, 'rgba(255,255,255,.9)');
  return texture(canvas);
}

/** A measurement's end, as the ruler marks one: a dot in the colour with a white rim. */
function dotTexture(colour: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const g = canvas.getContext('2d')!;
  for (const [r, fill] of [[24, '#fff'], [16, colour]] as const) {
    g.beginPath();
    g.arc(24, 24, r, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
  }
  return texture(canvas);
}

/**
 * A measurement's length as the ruler shows one, on its layer's colour, with dark text
 * on a light colour; the opened one inside a ring of the colour. Its size in CSS px.
 */
function labelTexture(text: string, colour: string, open: boolean): { texture: THREE.CanvasTexture; w: number; h: number } {
  const k = 3;
  const font = `600 ${13 * k}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
  const g0 = document.createElement('canvas').getContext('2d')!;
  g0.font = font;
  const ring = open ? 4 : 0;
  const w = Math.ceil(g0.measureText(text).width / k) + 16 + 2 * ring;
  const h = 20 + 2 * ring;
  const canvas = document.createElement('canvas');
  canvas.width = w * k;
  canvas.height = h * k;
  const g = canvas.getContext('2d')!;
  const box = (inset: number, fill: string) => {
    g.beginPath();
    g.roundRect(inset * k, inset * k, (w - 2 * inset) * k, (h - 2 * inset) * k, Math.max(1, 5 + ring - inset) * k);
    g.fillStyle = fill;
    g.fill();
  };
  if (open) {
    g.globalAlpha = 0.35;
    box(0, colour);
    g.globalAlpha = 1;
    box(ring - 1.5, '#fff');
  }
  box(ring, colour);
  const [r, gr, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255);
  g.fillStyle = 0.2126 * r + 0.7152 * gr + 0.0722 * b > 0.6 ? '#23272e' : '#fff';
  g.font = font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, (w / 2) * k, (h / 2 + 0.5) * k);
  return { texture: texture(canvas), w, h };
}

function texture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
