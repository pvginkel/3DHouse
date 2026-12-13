/**
 * The page's notes, drawn as tags: a round marker in its layer's colour that stands a
 * little off its face, always faces the camera and keeps its size on screen. Solid
 * surfaces in front hide it, ghosts do not; it hides with what it is on (a level the
 * cut-away hides, the part above the cut). The opened note's tag is larger and ringed.
 */
import * as THREE from 'three';
import { Anchors, type Anchor, type AnchorSpot } from './anchors';
import type { ViewerCtx } from './context';

export interface NoteTag {
  id: string;
  anchor: Anchor;
  /** The layer's colour, `#rrggbb`. */
  colour: string;
}

interface Tag {
  note: NoteTag;
  spot: AnchorSpot | null;
  sprite: THREE.Sprite;
}

/** Diameter on screen, CSS px. */
const TAG_PX = 22;
const OPEN_PX = 36;
/** How far the tag stands off its face, cm. */
const LIFT = 4;

export class Notes {
  /** The anchors of the current house. */
  anchors: Anchors;
  private tags: Tag[] = [];
  private open: string | null = null;
  private readonly group = new THREE.Group();
  private readonly materials = new Map<string, THREE.SpriteMaterial>();

  constructor(private readonly ctx: ViewerCtx) {
    this.group.name = 'notes';
    ctx.scene.add(this.group);
    this.anchors = new Anchors(ctx.built());
  }

  set(notes: NoteTag[]): void {
    for (const t of this.tags) t.sprite.removeFromParent();
    this.tags = notes.map((note) => {
      const sprite = new THREE.Sprite();
      sprite.name = `note:${note.id}`;
      // Shown by update(), once it stands where it belongs.
      sprite.visible = false;
      this.group.add(sprite);
      return { note, spot: null, sprite };
    });
    this.rebuild();
  }

  /** Resolves every note again, on the current house. */
  rebuild(): void {
    this.anchors = new Anchors(this.ctx.built());
    for (const t of this.tags) {
      t.spot = this.anchors.resolve(t.note.anchor);
      this.style(t);
    }
    this.ctx.invalidate();
  }

  lost(): string[] {
    return this.tags.filter((t) => !t.spot).map((t) => t.note.id);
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
    for (const t of this.tags) {
      const s = t.spot;
      const shown = !!s && model.elements.get(t.note.anchor.element)?.state !== 'hidden' && !(clipZ !== null && s.point[2] > clipZ + 0.5);
      t.sprite.visible = shown;
      if (!shown) continue;
      const size = (t.note.id === this.open ? OPEN_PX : TAG_PX) * px;
      t.sprite.scale.set(size, size, 1);
      const p = new THREE.Vector3(...s.point).addScaledVector(new THREE.Vector3(...s.normal), LIFT);
      // Drawn as a disc facing the camera, it would cut into its face at a slant:
      // brought towards the camera by its radius, it stays on the same spot on screen.
      if (persp) {
        const v = p.clone().sub(eye);
        const d = v.length();
        p.copy(eye).addScaledVector(v, 1 - Math.min((size * d) / 2, d / 2) / d);
      } else p.addScaledVector(fwd, -size / 2);
      t.sprite.position.copy(p);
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
    let best: { tag: Tag; d: number } | null = null;
    for (const t of this.tags) {
      if (!t.sprite.visible) continue;
      const v = t.sprite.position.clone().project(cam);
      const d = Math.hypot(((v.x + 1) / 2) * w - x, ((1 - v.y) / 2) * h - y);
      const r = (t.note.id === this.open ? OPEN_PX : TAG_PX) / 2 + 2;
      if (d <= r && (!best || d < best.d)) best = { tag: t, d };
    }
    if (!best) return null;
    const ray = this.ctx.raycaster(x, y).ray;
    return ray.origin.distanceTo(best.tag.sprite.position) <= solid() + 1 ? best.tag.note.id : null;
  }

  private style(t: Tag): void {
    const open = t.note.id === this.open;
    t.sprite.material = this.material(t.note.colour, open);
    t.sprite.renderOrder = open ? 31 : 30;
  }

  private material(colour: string, open: boolean): THREE.SpriteMaterial {
    const key = `${colour}|${open}`;
    let m = this.materials.get(key);
    if (!m) {
      m = new THREE.SpriteMaterial({ map: tagTexture(colour, open), transparent: true, depthWrite: false, sizeAttenuation: false });
      this.materials.set(key, m);
    }
    return m;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const m of this.materials.values()) {
      m.map?.dispose();
      m.dispose();
    }
  }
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
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
