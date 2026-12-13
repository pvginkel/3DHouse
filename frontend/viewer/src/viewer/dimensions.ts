/**
 * Hover dimensions: the element under the pointer is highlighted and gets dimension
 * lines in 3D with readable labels (≈, in cm):
 *   wall      length and height
 *   opening   width, height (a triangle's along its vertical side), sill; its shape
 *             (when not a rectangle) and panel count in the title
 *   room      width × depth and ceiling height (hovering its floor)
 * Lines are drawn on top of everything so they never hide inside a wall.
 */
import * as THREE from 'three';
import type { BuiltElement, BuiltRoom } from '../build/house';
import { bounds } from '../geom/clip';
import type { ViewerCtx } from './context';
import { palette } from './materials';
import { cm, escapeHtml } from './overlay';

export type DimTarget = { kind: 'element'; id: string; normal?: THREE.Vector3; point?: THREE.Vector3 } | { kind: 'room'; id: string };

type V = THREE.Vector3;
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export class Dimensions {
  private readonly group = new THREE.Group();
  private readonly lineMat = new THREE.LineBasicMaterial({ color: palette.measure, depthTest: false, transparent: true });
  private readonly outlineMat = new THREE.LineBasicMaterial({ color: palette.accent, depthTest: false, transparent: true });
  private readonly fillMat = new THREE.MeshBasicMaterial({ color: palette.accent, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  private key: string | null = null;

  constructor(private readonly ctx: ViewerCtx) {
    this.group.name = 'dimensions';
    this.group.renderOrder = 20;
    ctx.scene.add(this.group);
  }

  current(): string | null {
    return this.key;
  }

  show(target: DimTarget | null): void {
    const key = target ? `${target.kind}:${target.id}` : null;
    if (key === this.key && !(target?.kind === 'element' && target.normal)) return;
    this.clear();
    if (!target) return;
    this.key = key;
    const model = this.ctx.model();
    if (target.kind === 'room') {
      const r = model.rooms.get(target.id)?.built;
      if (r) this.room(r);
    } else {
      const v = model.elements.get(target.id);
      if (!v) return;
      model.setHighlight(target.id);
      const e = v.built;
      if (e.kind === 'wall') this.wall(e, target.normal, target.point);
      else if (e.kind === 'opening') this.opening(e, target.normal);
    }
    this.ctx.invalidate();
  }

  clear(): void {
    this.key = null;
    for (const c of [...this.group.children]) {
      c.removeFromParent();
      if (c instanceof THREE.Mesh || c instanceof THREE.LineSegments || c instanceof THREE.LineLoop) c.geometry.dispose();
    }
    this.ctx.overlay.clear('dim:');
    this.ctx.model().setHighlight(null);
    this.ctx.invalidate();
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    this.lineMat.dispose();
    this.outlineMat.dispose();
    this.fillMat.dispose();
  }

  // --- per kind ---------------------------------------------------------------------

  private faceSide(nrm: [number, number], centre: V, normal?: V): number {
    if (normal && Math.abs(normal.x * nrm[0] + normal.y * nrm[1]) > 0.5) return Math.sign(normal.x * nrm[0] + normal.y * nrm[1]);
    const c = this.ctx.nav.position;
    return (c.x - centre.x) * nrm[0] + (c.y - centre.y) * nrm[1] >= 0 ? 1 : -1;
  }

  private wall(e: BuiltElement, normal?: V, point?: V): void {
    const w = e.wall!;
    const P = (s: number, t: number, z: number) => v3(w.from[0] + w.dir[0] * s + w.nrm[0] * t, w.from[1] + w.dir[1] * s + w.nrm[1] * t, z);
    const mid = P(w.len / 2, (w.tMin + w.tMax) / 2, w.baseZ);
    const side = this.faceSide(w.nrm, mid, normal);
    const t = side > 0 ? w.tMax : w.tMin;
    const out = v3(w.nrm[0] * side, w.nrm[1] * side, 0);
    const topAt = (s: number) => {
      const p = w.top;
      if (p.length === 1 || s <= p[0][0]) return p[0][1];
      for (let i = 1; i < p.length; i++) if (s <= p[i][0]) return p[i - 1][1] + ((p[i][1] - p[i - 1][1]) * (s - p[i - 1][0])) / (p[i][0] - p[i - 1][0]);
      return p[p.length - 1][1];
    };
    const topMin = Math.min(...w.top.map((p) => p[1]));
    const zl = Math.max(w.baseZ + 20, topMin - 25);
    const segs: number[] = [];
    const m1 = dim(segs, P(0, t, zl), P(w.len, t, zl), out, 10);
    let sNear = w.len - 20;
    if (point) {
      const s = (point.x - w.from[0]) * w.dir[0] + (point.y - w.from[1]) * w.dir[1];
      if (s < w.len / 2) sNear = 20;
    }
    const m2 = dim(segs, P(sNear, t, w.baseZ), P(sNear, t, topAt(sNear)), out, 10);
    this.lines(segs);
    this.label('len', cm(w.len), m1);
    this.label('h', cm(topAt(sNear) - w.baseZ), m2);
    this.title(e.name ?? e.id, P(w.len / 2, t, topMin).addScaledVector(out, 10).add(v3(0, 0, 30)));
  }

  private opening(e: BuiltElement, normal?: V): void {
    const o = e.opening!;
    const shape = o.shape === 'rectangle' ? '' : ` · ${o.shape}`;
    const title = `${escapeHtml(e.name ?? e.id)}${shape} · ${o.panels} ${o.panels === 1 ? 'panel' : 'panels'}`;
    const segs: number[] = [];
    if (o.wall && e.host) {
      const host = this.ctx.model().elements.get(e.host)?.built.wall;
      if (!host) return;
      const { s0, s1, z0, z1, floorZ } = o.wall;
      const P = (s: number, t: number, z: number) => v3(host.from[0] + host.dir[0] * s + host.nrm[0] * t, host.from[1] + host.dir[1] * s + host.nrm[1] * t, z);
      const side = this.faceSide(host.nrm, P((s0 + s1) / 2, 0, z0), normal);
      const t = side > 0 ? host.tMax : host.tMin;
      const dir = v3(host.dir[0], host.dir[1], 0);
      const up = v3(0, 0, 1);
      const mw = dim(segs, P(s0, t, z1), P(s1, t, z1), up, 14);
      // A triangle's height is measured along its vertical side.
      const hFrom = o.tall === 'from';
      const mh = hFrom ? dim(segs, P(s0, t, z0), P(s0, t, z1), dir.clone().negate(), 14) : dim(segs, P(s1, t, z0), P(s1, t, z1), dir, 14);
      this.label('w', cm(s1 - s0), mw);
      this.label('h', cm(z1 - z0), mh);
      if (z0 - floorZ > 1) {
        const ms = dim(segs, P(s0, t, floorZ), P(s0, t, z0), dir.clone().negate(), 14);
        this.label('sill', `sill ${cm(z0 - floorZ)}`, ms);
      }
      this.lines(segs);
      this.titleHtml(title, P((s0 + s1) / 2, t, z1 + 45));
    } else if (o.roof) {
      const r = o.roof;
      const c = v3(...r.centre);
      const h = v3(...r.h);
      const s = v3(...r.s);
      const n = v3(...r.n);
      const corner = (a: number, b: number) => c.clone().addScaledVector(h, a * r.width / 2).addScaledVector(s, b * r.length / 2).addScaledVector(n, 2);
      const mw = dim(segs, corner(-1, -1), corner(1, -1), s.clone().negate(), 14);
      const ml = dim(segs, corner(1, -1), corner(1, 1), h, 14);
      this.label('w', cm(r.width), mw);
      this.label('l', cm(r.length), ml);
      this.lines(segs);
      this.titleHtml(title, corner(0, 1).addScaledVector(s, 30));
    }
  }

  private room(r: BuiltRoom): void {
    const b = bounds(r.rings);
    const z = r.floorZ + 1;
    const segs: number[] = [];
    const mw = dim(segs, v3(b.minX, b.minY, z), v3(b.maxX, b.minY, z), v3(0, 1, 0), 30);
    const md = dim(segs, v3(b.minX, b.minY, z), v3(b.minX, b.maxY, z), v3(1, 0, 0), 30);
    this.label('w', cm(b.maxX - b.minX), mw);
    this.label('d', cm(b.maxY - b.minY), md);
    let ceiling = '';
    if (!r.outdoor) {
      const cx = b.maxX - 30;
      const cy = b.maxY - 30;
      const mc = dim(segs, v3(cx, cy, r.floorZ), v3(cx, cy, r.ceilingZ), v3(-0.7, -0.7, 0), 10);
      this.label('c', `ceiling ${cm(r.ceilingZ - r.floorZ)}`, mc);
      ceiling = ` · ceiling ${cm(r.ceilingZ - r.floorZ)}`;
    }
    this.lines(segs);
    // Floor highlight.
    for (const ring of r.rings) {
      const pts = ring.map(([x, y]) => v3(x, y, z));
      const loop = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), this.outlineMat);
      loop.renderOrder = 20;
      this.group.add(loop);
      const shape = new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y)));
      const fill = new THREE.Mesh(new THREE.ShapeGeometry(shape).translate(0, 0, z), this.fillMat);
      fill.renderOrder = 19;
      this.group.add(fill);
    }
    const a = r.interior ?? [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
    this.titleHtml(
      `${escapeHtml(r.room.name)} · ${Math.round(b.maxX - b.minX)} × ${Math.round(b.maxY - b.minY)} cm${ceiling}`,
      v3(a[0], a[1], z + 5),
    );
  }

  // --- drawing ----------------------------------------------------------------------

  private lines(segs: number[]): void {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
    const l = new THREE.LineSegments(g, this.lineMat);
    l.renderOrder = 21;
    this.group.add(l);
  }

  private label(key: string, text: string, at: V): void {
    this.ctx.overlay.set(`dim:${key}`, 'hv-dim', escapeHtml(text), at);
  }

  private title(text: string, at: V): void {
    this.titleHtml(escapeHtml(text), at);
  }

  private titleHtml(html: string, at: V): void {
    this.ctx.overlay.set('dim:title', 'hv-title', html, at, { dy: -16 });
  }
}

/**
 * An architectural dimension from a to b, offset by `d` along unit `off`: extension
 * lines, the dimension line and slashed ticks. Returns the label point.
 */
export function dim(segs: number[], a: V, b: V, off: V, d: number): V {
  const A = a.clone().addScaledVector(off, d);
  const B = b.clone().addScaledVector(off, d);
  const push = (p: V, q: V) => segs.push(p.x, p.y, p.z, q.x, q.y, q.z);
  push(a.clone().addScaledVector(off, 2), A.clone().addScaledVector(off, 5));
  push(b.clone().addScaledVector(off, 2), B.clone().addScaledVector(off, 5));
  push(A, B);
  const along = B.clone().sub(A).normalize();
  const tick = along.clone().add(off).normalize().multiplyScalar(5);
  push(A.clone().sub(tick), A.clone().add(tick));
  push(B.clone().sub(tick), B.clone().add(tick));
  return A.add(B).multiplyScalar(0.5);
}

