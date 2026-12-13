/**
 * The page's controls around the viewer: Overview, level, room, ghost strength,
 * ruler and underlays, plus a one-line hint for the current mode and a banner for
 * problems in the house file. On a phone the toolbar folds into one button.
 * Plain DOM, using only the viewer API, so the phase 2 site can replace it.
 */
import type { Viewer, ViewerState } from '../index';
import { icons } from './icons';

export interface Toolbar {
  showProblems(error: string | null, warnings: string[], source: string): void;
  dispose(): void;
}

export function createToolbar(root: HTMLElement, viewer: Viewer): Toolbar {
  root.innerHTML = `
    <button type="button" class="tb-menu" aria-label="Menu" aria-expanded="false">${icons.menu}</button>
    <div class="toolbar">
      <button type="button" class="tb-btn home" title="Back to the overview of the whole house">${icons.home}<span>Overview</span></button>
      <select class="tb-select level" aria-label="Level" title="Show the house up to a level, cut open"></select>
      <select class="tb-select rooms" aria-label="Go to a room" title="Step into a room"></select>
      <label class="tb-ghost" title="How much of the rest of the house shows">${icons.ghost}<input type="range" min="0" max="100" step="1" aria-label="Ghost strength" /></label>
      <button type="button" class="tb-btn ruler" aria-pressed="false" title="Measure between two points">${icons.ruler}<span>Ruler</span></button>
      <div class="tb-pop">
        <button type="button" class="tb-btn underlays" aria-expanded="false" title="Show the original drawings in the model">${icons.layers}<span>Drawings</span></button>
        <div class="tb-panel" hidden>
          <label><input type="checkbox" class="ul-floor" /> Floor plans</label>
          <input type="range" class="ul-floor-op" min="10" max="100" aria-label="Floor plan opacity" />
          <label><input type="checkbox" class="ul-elev" /> Elevations</label>
          <input type="range" class="ul-elev-op" min="10" max="100" aria-label="Elevation opacity" />
        </div>
      </div>
    </div>
    <div class="hint"></div>
    <div class="banner" hidden></div>
  `;
  const q = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  const menu = q<HTMLButtonElement>('.tb-menu');
  const bar = q<HTMLDivElement>('.toolbar');
  const home = q<HTMLButtonElement>('.home');
  const level = q<HTMLSelectElement>('.level');
  const rooms = q<HTMLSelectElement>('.rooms');
  const ghost = q<HTMLInputElement>('.tb-ghost input');
  const ruler = q<HTMLButtonElement>('.ruler');
  const ulBtn = q<HTMLButtonElement>('.underlays');
  const ulPanel = q<HTMLDivElement>('.tb-panel');
  const ulFloor = q<HTMLInputElement>('.ul-floor');
  const ulFloorOp = q<HTMLInputElement>('.ul-floor-op');
  const ulElev = q<HTMLInputElement>('.ul-elev');
  const ulElevOp = q<HTMLInputElement>('.ul-elev-op');
  const hint = q<HTMLDivElement>('.hint');
  const banner = q<HTMLDivElement>('.banner');
  const touch = matchMedia('(pointer: coarse)').matches;

  const closeMenu = () => {
    root.classList.remove('menu-open');
    menu.setAttribute('aria-expanded', 'false');
    menu.innerHTML = icons.menu;
  };
  menu.addEventListener('click', () => {
    const open = !root.classList.contains('menu-open');
    root.classList.toggle('menu-open', open);
    menu.setAttribute('aria-expanded', String(open));
    menu.innerHTML = open ? icons.close : icons.menu;
  });

  const fill = () => {
    level.innerHTML = '';
    const all = new Option('All levels', '');
    level.append(all);
    for (const l of viewer.levels()) level.append(new Option(l.name, l.id));
    rooms.innerHTML = '';
    rooms.append(new Option('Go to a room…', ''));
    const groups = new Map<string, HTMLOptGroupElement>();
    for (const r of viewer.rooms()) {
      let g = groups.get(r.levelId);
      if (!g) {
        g = document.createElement('optgroup');
        g.label = r.levelName;
        groups.set(r.levelId, g);
        rooms.append(g);
      }
      g.append(new Option(r.name, r.id));
    }
    sync(viewer.state());
  };

  const sync = (s: ViewerState) => {
    level.value = s.level ?? '';
    rooms.value = s.room ?? '';
    ruler.setAttribute('aria-pressed', String(s.ruler));
    ruler.classList.toggle('on', s.ruler);
    const u = s.underlays;
    ulBtn.disabled = !u.floorAvailable && !u.elevationAvailable;
    ulFloor.disabled = ulFloorOp.disabled = !u.floorAvailable;
    ulElev.disabled = ulElevOp.disabled = !u.elevationAvailable;
    ulFloor.checked = u.floor;
    ulElev.checked = u.elevation;
    ulFloorOp.value = String(Math.round(u.floorOpacity * 100));
    ulElevOp.value = String(Math.round(u.elevationOpacity * 100));
    ulBtn.classList.toggle('on', u.floor || u.elevation);
    hint.textContent = s.placing
      ? touch
        ? 'Tap a wall, door, window, floor, ceiling or roof to place the note'
        : 'Click a wall, door, window, floor, ceiling or roof to place the note · Esc to stop'
      : s.ruler
        ? touch
          ? 'Tap two points to measure · tap Ruler to stop'
          : 'Click two points to measure · Esc to stop'
        : s.mode === 'room'
          ? touch
            ? 'Drag to look around · tap the floor to walk · double-tap a room to step in'
            : 'Drag to look around · click the floor or use WASD to walk · double-click a room to step in'
          : touch
            ? 'Drag to turn · two fingers to move and zoom · double-tap a room to step in'
            : 'Drag to turn · right-drag to move · scroll to zoom · double-click a room to step in';
  };

  home.addEventListener('click', () => {
    viewer.goHome();
    closeMenu();
  });
  level.addEventListener('change', () => {
    viewer.setLevel(level.value || null);
    level.blur();
    closeMenu();
  });
  rooms.addEventListener('change', () => {
    if (rooms.value) viewer.enterRoom(rooms.value);
    else viewer.goHome();
    rooms.blur();
    closeMenu();
  });
  ghost.value = String(Math.round(viewer.ghostStrength() * 100));
  ghost.addEventListener('input', () => viewer.setGhostStrength(Number(ghost.value) / 100));
  ruler.addEventListener('click', () => {
    viewer.setRuler(!viewer.state().ruler);
    closeMenu();
  });
  ulBtn.addEventListener('click', () => {
    ulPanel.hidden = !ulPanel.hidden;
    ulBtn.setAttribute('aria-expanded', String(!ulPanel.hidden));
  });
  ulFloor.addEventListener('change', () => viewer.setUnderlays({ floor: ulFloor.checked }));
  ulElev.addEventListener('change', () => viewer.setUnderlays({ elevation: ulElev.checked }));
  ulFloorOp.addEventListener('input', () => viewer.setUnderlays({ floor: true, floorOpacity: Number(ulFloorOp.value) / 100 }));
  ulElevOp.addEventListener('input', () => viewer.setUnderlays({ elevation: true, elevationOpacity: Number(ulElevOp.value) / 100 }));
  const outside = (e: PointerEvent) => {
    if (!ulPanel.hidden && !(e.target as HTMLElement).closest('.tb-pop')) {
      ulPanel.hidden = true;
      ulBtn.setAttribute('aria-expanded', 'false');
    }
  };
  document.addEventListener('pointerdown', outside);

  const offs = [viewer.on('statechange', sync), viewer.on('housechange', fill)];
  fill();
  void bar;

  return {
    showProblems(error, warnings, source) {
      if (!error && warnings.length === 0) {
        banner.hidden = true;
        return;
      }
      banner.hidden = false;
      banner.className = error ? 'banner error' : 'banner warn';
      banner.innerHTML = '';
      const head = document.createElement('div');
      head.className = 'head';
      head.textContent = error
        ? `${source}: not loaded, showing the last good version`
        : `${source}: ${warnings.length} warning${warnings.length > 1 ? 's' : ''}`;
      head.addEventListener('click', () => banner.classList.toggle('open'));
      const list = document.createElement('ul');
      for (const w of (error ? [error] : []).concat(warnings)) {
        const li = document.createElement('li');
        li.textContent = w;
        list.append(li);
      }
      banner.append(head, list);
    },
    dispose() {
      for (const off of offs) off();
      document.removeEventListener('pointerdown', outside);
      root.innerHTML = '';
    },
  };
}
