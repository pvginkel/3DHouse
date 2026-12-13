/**
 * The thin page UI around the viewer: overview button, room list, ghost slider,
 * a gesture hint and a banner for problems in the house file. Plain DOM; the phase 2
 * React site can replace it, the viewer API is all it uses.
 */
import type { Viewer } from '../index';

export interface Toolbar {
  showProblems(error: string | null, warnings: string[], source: string): void;
  dispose(): void;
}

const HOME_ICON =
  '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5M5.5 9.5V20h5v-5.5h3V20h5V9.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>';

export function createToolbar(root: HTMLElement, viewer: Viewer): Toolbar {
  root.innerHTML = `
    <div class="toolbar">
      <button type="button" class="home" title="Back to the overview">${HOME_ICON}<span>Overview</span></button>
      <select class="rooms" aria-label="Go to a room"></select>
      <label class="ghost" title="How much of the rest of the house shows">
        <span>Ghost</span>
        <input type="range" min="0" max="100" step="1" />
      </label>
    </div>
    <div class="hint"></div>
    <div class="banner" hidden></div>
  `;
  const home = root.querySelector<HTMLButtonElement>('.home')!;
  const rooms = root.querySelector<HTMLSelectElement>('.rooms')!;
  const slider = root.querySelector<HTMLInputElement>('.ghost input')!;
  const hint = root.querySelector<HTMLDivElement>('.hint')!;
  const banner = root.querySelector<HTMLDivElement>('.banner')!;

  const fillRooms = () => {
    rooms.innerHTML = '';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = 'Go to a room…';
    rooms.append(none);
    const byLevel = new Map<string, HTMLOptGroupElement>();
    for (const r of viewer.rooms()) {
      let g = byLevel.get(r.levelId);
      if (!g) {
        g = document.createElement('optgroup');
        g.label = r.levelName;
        byLevel.set(r.levelId, g);
        rooms.append(g);
      }
      const o = document.createElement('option');
      o.value = r.id;
      o.textContent = r.name;
      g.append(o);
    }
    rooms.value = viewer.currentRoom() ?? '';
  };

  const touch = matchMedia('(pointer: coarse)').matches;
  const setHint = () => {
    const inRoom = viewer.currentRoom() !== null;
    hint.textContent = inRoom
      ? touch
        ? 'Drag to look around · double-tap another room to go there'
        : 'Drag to look around · double-click another room to go there'
      : touch
        ? 'Drag to turn · two fingers to move and zoom · double-tap a room to step in'
        : 'Drag to turn · right-drag to move · scroll to zoom · double-click a room to step in';
  };

  home.addEventListener('click', () => viewer.goHome());
  rooms.addEventListener('change', () => {
    if (rooms.value) viewer.enterRoom(rooms.value);
    else viewer.goHome();
    rooms.blur();
  });
  slider.value = String(Math.round(viewer.ghostStrength() * 100));
  slider.addEventListener('input', () => viewer.setGhostStrength(Number(slider.value) / 100));

  const offRoom = viewer.on('roomchange', (id) => {
    rooms.value = id ?? '';
    setHint();
  });
  const offHouse = viewer.on('housechange', () => fillRooms());
  fillRooms();
  setHint();

  return {
    showProblems(error, warnings, source) {
      if (!error && warnings.length === 0) {
        banner.hidden = true;
        return;
      }
      banner.hidden = false;
      banner.className = error ? 'banner error' : 'banner warn';
      const items = (error ? [error] : []).concat(warnings);
      banner.innerHTML = '';
      const head = document.createElement('div');
      head.className = 'head';
      head.textContent = error
        ? `${source}: not loaded, showing the last good version`
        : `${source}: ${warnings.length} warning${warnings.length > 1 ? 's' : ''}`;
      head.addEventListener('click', () => banner.classList.toggle('open'));
      const list = document.createElement('ul');
      for (const w of items) {
        const li = document.createElement('li');
        li.textContent = w;
        list.append(li);
      }
      banner.append(head, list);
    },
    dispose() {
      offRoom();
      offHouse();
      root.innerHTML = '';
    },
  };
}
