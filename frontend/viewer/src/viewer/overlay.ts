/**
 * A DOM layer over the canvas for text that must stay readable at any zoom: room
 * labels, dimension values, ruler results and snap markers. Each item is anchored
 * to a world point and repositioned after every rendered frame.
 */
import * as THREE from 'three';

const CSS = `
.hv-overlay { position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  font: 12px/1.25 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
.hv-item { position: absolute; left: 0; top: 0; white-space: nowrap; will-change: transform; }
.hv-room { color: #3d434c; font-size: 12px; letter-spacing: .02em; padding: 1px 6px;
  background: rgba(255,255,255,.72); border-radius: 4px; }
.hv-room.current { font-weight: 600; }
.hv-dim { color: #8a3510; background: #fff; border: 1px solid #e3a17f; border-radius: 4px;
  padding: 0 5px; font-size: 12px; font-variant-numeric: tabular-nums;
  box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.hv-title { color: #fff; background: rgba(35,39,46,.82); border-radius: 5px; padding: 2px 8px;
  font-size: 12px; }
.hv-measure { color: #fff; background: #c4501a; border-radius: 5px; padding: 2px 8px;
  font-size: 13px; font-weight: 600; text-align: center; font-variant-numeric: tabular-nums; }
.hv-measure small { display: block; font-weight: 400; font-size: 11px; opacity: .9; }
.hv-snap { width: 12px; height: 12px; box-sizing: border-box;
  border: 2px solid #c4501a; background: rgba(255,255,255,.6); }
.hv-snap.surface { border-radius: 50%; }
/* The diamond turns on ::before: a rotate on the item would turn the translate that places it. */
.hv-snap.edge { border: 0; background: none; }
.hv-snap.edge::before { content: ''; position: absolute; inset: 0; border: 2px solid #c4501a;
  background: rgba(255,255,255,.6); border-radius: 2px; rotate: 45deg; }
.hv-snap.corner { background: #c4501a; }
.hv-pt { width: 8px; height: 8px; border-radius: 50%; background: #c4501a;
  box-shadow: 0 0 0 2px #fff; }
.hv-caption { position: absolute; left: 50%; transform: translateX(-50%); top: 12px;
  color: #3d434c; background: rgba(255,255,255,.8); border-radius: 6px; padding: 3px 10px;
  font-size: 13px; }
`;

let injected = false;

interface Item {
  el: HTMLDivElement;
  pos: THREE.Vector3;
  /** Pixel offset applied after projection. */
  dx: number;
  dy: number;
  center: boolean;
  /** Lower priority items hide when they overlap a higher one (room labels). */
  priority: number;
  w: number;
  h: number;
}

export class Overlay {
  readonly el: HTMLDivElement;
  private readonly items = new Map<string, Item>();
  private readonly v = new THREE.Vector3();
  private caption: HTMLDivElement;

  constructor(container: HTMLElement) {
    if (!injected) {
      const style = document.createElement('style');
      style.textContent = CSS;
      document.head.appendChild(style);
      injected = true;
    }
    this.el = document.createElement('div');
    this.el.className = 'hv-overlay';
    container.appendChild(this.el);
    this.caption = document.createElement('div');
    this.caption.className = 'hv-caption';
    this.caption.hidden = true;
    this.el.appendChild(this.caption);
  }

  /** Adds or updates an anchored item. `html` is trusted markup built by the viewer. */
  set(
    key: string,
    cls: string,
    html: string,
    pos: THREE.Vector3,
    opts: { dx?: number; dy?: number; center?: boolean; priority?: number } = {},
  ): HTMLDivElement {
    let it = this.items.get(key);
    if (!it) {
      const el = document.createElement('div');
      this.el.appendChild(el);
      it = { el, pos: new THREE.Vector3(), dx: 0, dy: 0, center: true, priority: 100, w: -1, h: -1 };
      this.items.set(key, it);
    }
    const cn = `hv-item ${cls}`;
    if (it.el.className !== cn) it.el.className = cn;
    if (it.el.innerHTML !== html) {
      it.el.innerHTML = html;
      it.w = -1;
    }
    it.priority = opts.priority ?? 100;
    it.pos.copy(pos);
    it.dx = opts.dx ?? 0;
    it.dy = opts.dy ?? 0;
    it.center = opts.center ?? true;
    return it.el;
  }

  remove(key: string): void {
    const it = this.items.get(key);
    if (!it) return;
    it.el.remove();
    this.items.delete(key);
  }

  /** Removes every item whose key starts with `prefix`. */
  clear(prefix: string): void {
    for (const k of [...this.items.keys()]) if (k.startsWith(prefix)) this.remove(k);
  }

  setCaption(text: string | null): void {
    this.caption.hidden = !text;
    this.caption.textContent = text ?? '';
  }

  update(camera: THREE.Camera, width: number, height: number): void {
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const order = [...this.items.values()].sort((a, b) => b.priority - a.priority);
    for (const it of order) {
      this.v.copy(it.pos).project(camera);
      let visible = this.v.z > -1 && this.v.z < 1 && Math.abs(this.v.x) < 1.2 && Math.abs(this.v.y) < 1.2;
      const x = ((this.v.x + 1) / 2) * width + it.dx;
      const y = ((1 - this.v.y) / 2) * height + it.dy;
      if (visible && it.priority < 100) {
        if (it.w < 0) {
          it.el.style.display = '';
          it.w = it.el.offsetWidth;
          it.h = it.el.offsetHeight;
        }
        const r = { x0: x - it.w / 2 - 2, y0: y - it.h / 2 - 1, x1: x + it.w / 2 + 2, y1: y + it.h / 2 + 1 };
        visible = !placed.some((p) => r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0);
        if (visible) placed.push(r);
      } else if (visible && it.center && it.w >= 0) {
        placed.push({ x0: x - it.w / 2, y0: y - it.h / 2, x1: x + it.w / 2, y1: y + it.h / 2 });
      }
      if (!visible) {
        it.el.style.display = 'none';
        continue;
      }
      it.el.style.display = '';
      if (it.priority >= 100 && it.w < 0 && it.center) {
        it.w = it.el.offsetWidth;
        it.h = it.el.offsetHeight;
        placed.push({ x0: x - it.w / 2, y0: y - it.h / 2, x1: x + it.w / 2, y1: y + it.h / 2 });
      }
      it.el.style.transform = it.center
        ? `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`
        : `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }

  dispose(): void {
    this.el.remove();
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** "≈ 291 cm". */
export function cm(v: number): string {
  return `≈ ${Math.round(v)} cm`;
}
