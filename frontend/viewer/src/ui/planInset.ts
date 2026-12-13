/**
 * The plan inset: a small floor plan of the current level in a corner, with the
 * camera position and view cone on it, so both sides of a phone call can see where
 * the camera is. Click a room on it to go there. It folds away to a button.
 */
import type { CameraInfo, PlanData, Viewer } from '../index';
import { pointInRings } from '../geom/clip';
import type { Ring } from '../geom/clip';
import { icons } from './icons';

export interface PlanInset {
  dispose(): void;
}

export function createPlanInset(root: HTMLElement, viewer: Viewer): PlanInset {
  const box = document.createElement('div');
  box.className = 'inset';
  box.innerHTML = `
    <div class="inset-head"><span class="inset-title"></span><button type="button" class="inset-fold" title="Hide the plan">–</button></div>
    <canvas></canvas>
  `;
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'inset-open';
  open.title = 'Show the floor plan';
  open.innerHTML = icons.plan;
  root.append(box, open);
  const canvas = box.querySelector('canvas')!;
  const title = box.querySelector<HTMLSpanElement>('.inset-title')!;
  const g = canvas.getContext('2d')!;

  const phone = matchMedia('(max-width: 640px)');
  let folded = phone.matches;
  const setFolded = (f: boolean) => {
    folded = f;
    box.hidden = f;
    open.hidden = !f;
    if (!f) draw();
  };
  box.querySelector('.inset-fold')!.addEventListener('click', () => setFolded(true));
  open.addEventListener('click', () => setFolded(false));

  let plan: PlanData | null = null;
  let scale = 1;
  let ox = 0;
  let oy = 0;
  let cssW = 0;
  let cssH = 0;

  const toCanvas = (x: number, y: number): [number, number] => [ox + (x - plan!.bounds.minX) * scale, oy + (plan!.bounds.maxY - y) * scale];
  const toPlan = (cx: number, cy: number): [number, number] => [(cx - ox) / scale + plan!.bounds.minX, plan!.bounds.maxY - (cy - oy) / scale];

  const layout = () => {
    const level = viewer.currentLevel();
    plan = viewer.planData(level);
    if (!plan) return;
    title.textContent = viewer.levels().find((l) => l.id === level)?.name ?? '';
    const b = plan.bounds;
    const w = Math.max(1, b.maxX - b.minX);
    const h = Math.max(1, b.maxY - b.minY);
    const maxW = phone.matches ? 128 : 220;
    const aspect = Math.min(1.5, Math.max(0.6, h / w));
    cssW = maxW;
    cssH = Math.round(maxW * aspect);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pad = 8;
    scale = Math.min((cssW - 2 * pad) / w, (cssH - 2 * pad) / h);
    ox = (cssW - w * scale) / 2;
    oy = (cssH - h * scale) / 2;
  };

  const path = (rings: Ring[]) => {
    g.beginPath();
    for (const r of rings) {
      r.forEach(([x, y], i) => {
        const [cx, cy] = toCanvas(x, y);
        if (i === 0) g.moveTo(cx, cy);
        else g.lineTo(cx, cy);
      });
      g.closePath();
    }
  };

  let cam: CameraInfo | null = null;
  const draw = () => {
    if (folded || !plan) return;
    g.clearRect(0, 0, cssW, cssH);
    const current = viewer.currentRoom();
    for (const r of plan.rooms) {
      path(r.rings);
      if (r.outdoor) {
        g.setLineDash([3, 3]);
        g.strokeStyle = '#9aa3ad';
        g.lineWidth = 1;
        g.stroke();
        g.setLineDash([]);
      } else {
        g.fillStyle = r.id === current ? '#cfe3f0' : '#fbfaf7';
        g.fill();
      }
    }
    path(plan.walls);
    g.fillStyle = '#4a4f57';
    g.fill('evenodd');

    cam = viewer.camera();
    if (cam.projection === 'perspective') {
      const [px, py] = cam.position;
      const [tx, ty] = cam.target;
      const dir = Math.atan2(ty - py, tx - px);
      let [ax, ay] = toCanvas(px, py);
      // An overview camera stands far outside: put the cone on the plan's edge.
      const inside = ax > 0 && ax < cssW && ay > 0 && ay < cssH;
      if (!inside) {
        const [cx, cy] = toCanvas(tx, ty);
        const t = edgeT(cx, cy, ax - cx, ay - cy, cssW, cssH);
        ax = cx + (ax - cx) * t;
        ay = cy + (ay - cy) * t;
      }
      const half = ((Math.min(cam.hfov, 120) / 2) * Math.PI) / 180;
      const len = Math.max(26, Math.min(cssW, cssH) * 0.28);
      // Canvas y runs down: negate angles.
      g.beginPath();
      g.moveTo(ax, ay);
      g.arc(ax, ay, len, -dir - half, -dir + half);
      g.closePath();
      g.fillStyle = 'rgba(43,123,176,0.28)';
      g.fill();
      g.beginPath();
      g.arc(ax, ay, 4, 0, Math.PI * 2);
      g.fillStyle = '#2b7bb0';
      g.fill();
      g.strokeStyle = '#fff';
      g.lineWidth = 1.5;
      g.stroke();
    }
  };

  let scheduled = false;
  const redraw = (relayout = false) => {
    if (relayout) layout();
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      draw();
    });
  };

  let lastLevel = '';
  const offs = [
    viewer.on('camerachange', () => {
      const l = viewer.currentLevel();
      redraw(l !== lastLevel);
      lastLevel = l;
    }),
    viewer.on('statechange', () => redraw(true)),
    viewer.on('housechange', () => redraw(true)),
  ];

  const roomAt = (e: MouseEvent) => {
    if (!plan) return null;
    const rect = canvas.getBoundingClientRect();
    const p = toPlan(e.clientX - rect.left, e.clientY - rect.top);
    return plan.rooms.find((r) => !r.outdoor && pointInRings(p, r.rings)) ?? plan.rooms.find((r) => pointInRings(p, r.rings)) ?? null;
  };
  canvas.addEventListener('click', (e) => {
    const r = roomAt(e);
    if (r) viewer.enterRoom(r.id);
  });
  canvas.addEventListener('mousemove', (e) => {
    const r = roomAt(e);
    canvas.style.cursor = r ? 'pointer' : 'default';
    canvas.title = r ? r.name : '';
  });

  setFolded(folded);
  layout();
  draw();

  return {
    dispose() {
      for (const off of offs) off();
      box.remove();
      open.remove();
    },
  };
}

/** Parameter t ∈ (0, 1] where the ray from (cx, cy) along (dx, dy) leaves the box. */
function edgeT(cx: number, cy: number, dx: number, dy: number, w: number, h: number): number {
  const m = 6;
  let t = 1;
  if (dx > 0) t = Math.min(t, (w - m - cx) / dx);
  if (dx < 0) t = Math.min(t, (m - cx) / dx);
  if (dy > 0) t = Math.min(t, (h - m - cy) / dy);
  if (dy < 0) t = Math.min(t, (m - cy) / dy);
  return Math.max(0, t);
}
