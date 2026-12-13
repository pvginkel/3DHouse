/**
 * The ruler: pick two points, get the distance, with its horizontal and vertical
 * parts when both matter. Each pick snaps to a corner, else an edge, else the surface
 * under the pointer, and a marker shows which. A third pick starts a new measurement.
 * Each pick keeps what it was made on, so the page can pin the ends as notes are.
 */
import * as THREE from 'three';
import type { ViewerCtx } from './context';
import { palette } from './materials';
import { cm } from './overlay';

export interface Snap {
  point: THREE.Vector3;
  kind: 'corner' | 'edge' | 'surface';
  /** The element of the surface, or of the corner's or the edge's line; null when not known. */
  element: string | null;
  /** On a surface: the face's normal. */
  normal: THREE.Vector3 | null;
  /** The direction the point was picked along. */
  dir: THREE.Vector3;
}

const CORNER_PX = 14;
const EDGE_PX = 9;

export class Ruler {
  active = false;
  private a: THREE.Vector3 | null = null;
  private b: THREE.Vector3 | null = null;
  /** What `a` and `b` were picked on. */
  private picks: Snap[] = [];
  private hover: Snap | null = null;
  private readonly group = new THREE.Group();
  private readonly mat = new THREE.LineBasicMaterial({ color: palette.measure, depthTest: false, transparent: true });
  private readonly legMat = new THREE.LineDashedMaterial({ color: palette.measure, depthTest: false, transparent: true, opacity: 0.7, dashSize: 8, gapSize: 6 });

  /** `changed` is called when a measurement is made or goes. */
  constructor(
    private readonly ctx: ViewerCtx,
    private readonly changed: () => void,
  ) {
    this.group.name = 'ruler';
    ctx.scene.add(this.group);
  }

  setActive(on: boolean): void {
    this.active = on;
    if (!on) this.clear();
    this.ctx.invalidate();
  }

  clear(): void {
    const had = !!this.b;
    this.a = this.b = null;
    this.picks = [];
    this.hover = null;
    this.redraw();
    if (had) this.changed();
  }

  /** Sets a measurement directly (API and screenshots), as if picked from where the camera is. */
  set(a: THREE.Vector3, b: THREE.Vector3): void {
    this.a = a.clone();
    this.b = b.clone();
    const eye = this.ctx.nav.camera.getWorldPosition(new THREE.Vector3());
    this.picks = [a, b].map((p) => ({ point: p.clone(), kind: 'corner', element: null, normal: null, dir: p.clone().sub(eye).normalize() }));
    this.hover = null;
    this.redraw();
    this.changed();
  }

  /** The two ends of the measurement shown, as picked; null until both are. */
  ends(): [Snap, Snap] | null {
    return this.b ? [this.picks[0], this.picks[1]] : null;
  }

  move(x: number, y: number): void {
    if (!this.active) return;
    this.hover = this.snap(x, y);
    this.redraw();
  }

  leave(): void {
    this.hover = null;
    this.redraw();
  }

  tap(x: number, y: number): void {
    const s = this.snap(x, y);
    if (!s) return;
    const had = !!this.b;
    if (!this.a || this.b) {
      this.a = s.point.clone();
      this.b = null;
      this.picks = [s];
    } else {
      this.b = s.point.clone();
      this.picks.push(s);
    }
    this.hover = s;
    this.redraw();
    if (had || this.b) this.changed();
  }

  /** The snapped point under a canvas position. */
  snap(x: number, y: number): Snap | null {
    const rc = this.ctx.raycaster(x, y);
    const model = this.ctx.model();
    const hits = rc.intersectObjects(model.visibleMeshes(), false);
    const solid = hits.find((h) => model.element(h.object)?.state === 'solid');
    const surface = solid ?? hits[0] ?? null;
    const limit = surface ? surface.distance + 4 : Infinity;
    const cam = this.ctx.nav.camera;
    const w = this.ctx.container.clientWidth;
    const h = this.ctx.container.clientHeight;
    const toPx = (p: THREE.Vector3) => {
      const v = p.clone().project(cam);
      return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h, ok: v.z > -1 && v.z < 1 };
    };
    const origin = rc.ray.origin;
    let corner: { p: THREE.Vector3; d: number; id: string } | null = null;
    let edge: { p: THREE.Vector3; d: number; id: string } | null = null;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const onRay = new THREE.Vector3();
    const onSeg = new THREE.Vector3();
    // Points that land on the same pixel (a vertical edge seen from above) tie: the
    // one nearest the surface under the pointer wins, not whichever came first.
    const better = (cur: { p: THREE.Vector3; d: number } | null, p: THREE.Vector3, d: number) => {
      if (!cur) return true;
      if (Math.abs(d - cur.d) > 1.5 || !surface) return d < cur.d;
      return p.distanceTo(surface.point) < cur.p.distanceTo(surface.point);
    };
    for (const v of model.elements.values()) {
      if (v.state === 'hidden') continue;
      for (const { line } of v.lines) {
        const pos = line.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i += 2) {
          a.fromBufferAttribute(pos, i);
          b.fromBufferAttribute(pos, i + 1);
          for (const p of [a, b]) {
            const s = toPx(p);
            if (!s.ok) continue;
            const d = Math.hypot(s.x - x, s.y - y);
            if (d < CORNER_PX && better(corner, p, d) && p.distanceTo(origin) <= limit) corner = { p: p.clone(), d, id: v.built.id };
          }
          rc.ray.distanceSqToSegment(a, b, onRay, onSeg);
          const s = toPx(onSeg);
          if (!s.ok) continue;
          const d = Math.hypot(s.x - x, s.y - y);
          if (d < EDGE_PX && better(edge, onSeg, d) && onSeg.distanceTo(origin) <= limit) edge = { p: onSeg.clone(), d, id: v.built.id };
        }
      }
    }
    const dir = rc.ray.direction.clone();
    if (corner) return { point: corner.p, kind: 'corner', element: corner.id, normal: null, dir };
    if (edge) return { point: edge.p, kind: 'edge', element: edge.id, normal: null, dir };
    if (surface) {
      const element = model.element(surface.object)?.built.id ?? null;
      return { point: surface.point.clone(), kind: 'surface', element, normal: surface.face?.normal.clone() ?? null, dir };
    }
    return null;
  }

  private redraw(): void {
    for (const c of [...this.group.children]) {
      c.removeFromParent();
      if (c instanceof THREE.Line) c.geometry.dispose();
    }
    const o = this.ctx.overlay;
    o.clear('ruler:');
    if (this.active && this.hover) o.set('ruler:snap', `hv-snap ${this.hover.kind}`, '', this.hover.point);
    const end = this.b ?? (this.a && this.hover ? this.hover.point : null);
    if (this.a) o.set('ruler:a', 'hv-pt', '', this.a);
    if (this.b) o.set('ruler:b', 'hv-pt', '', this.b);
    if (this.a && end) {
      const A = this.a;
      const B = end;
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([A, B]), this.mat);
      line.renderOrder = 22;
      this.group.add(line);
      const dh = Math.hypot(B.x - A.x, B.y - A.y);
      const dv = Math.abs(B.z - A.z);
      if (dh > 1 && dv > 1) {
        const lo = A.z < B.z ? A : B;
        const hi = A.z < B.z ? B : A;
        const knee = new THREE.Vector3(hi.x, hi.y, lo.z);
        const leg = new THREE.Line(new THREE.BufferGeometry().setFromPoints([lo, knee, hi]), this.legMat);
        leg.computeLineDistances();
        leg.renderOrder = 22;
        this.group.add(leg);
      }
      const parts = dh > 1 && dv > 1 ? `<small>↔ ${Math.round(dh)} · ↕ ${Math.round(dv)}</small>` : '';
      o.set('ruler:len', 'hv-measure', `${cm(A.distanceTo(B))}${parts}`, A.clone().add(B).multiplyScalar(0.5), { dy: -18 });
    }
    this.ctx.invalidate();
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    this.mat.dispose();
    this.legMat.dispose();
  }
}
