/**
 * Parses and generates a house file without a browser, and prints a summary with
 * every warning. Usage: pnpm viewer:check [path/to/house.yaml]
 * Default: ../../model/house.yaml if it exists, else fixtures/house.yaml.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHouse } from '../src/house/parse';
import { buildHouse } from '../src/build/house';

const here = path.dirname(fileURLToPath(import.meta.url));
const model = path.resolve(here, '../../../model/house.yaml');
const fixture = path.resolve(here, '../fixtures/house.yaml');
const arg = process.argv.slice(2).find((a) => !a.startsWith('-'));
const file = arg ? path.resolve(arg) : existsSync(model) ? model : fixture;

const t0 = performance.now();
const { house, warnings } = parseHouse(readFileSync(file, 'utf8'));
const built = buildHouse(house);
const ms = performance.now() - t0;

console.log(`${path.relative(process.cwd(), file)}: ${house.name}`);
console.log(
  `  ${house.levels.length} levels, ${house.walls.length} walls, ${house.openings.length} openings, ` +
    `${house.slabs.length} slabs, ${house.roofs.length} roofs, ${house.stairs.length} stairs, ${house.rooms.length} rooms`,
);
const tris = built.elements.reduce((n, e) => n + e.parts.reduce((m, p) => m + p.geometry.positions.length / 9, 0), 0);
const lines = built.elements.reduce((n, e) => n + e.parts.reduce((m, p) => m + p.geometry.edges.length / 6, 0), 0);
console.log(`  generated ${built.elements.length} elements, ${tris} triangles, ${lines} edge lines in ${ms.toFixed(0)} ms`);
const b = built.bbox;
console.log(`  bounds x ${b.min[0].toFixed(0)}..${b.max[0].toFixed(0)}, y ${b.min[1].toFixed(0)}..${b.max[1].toFixed(0)}, z ${b.min[2].toFixed(0)}..${b.max[2].toFixed(0)}`);
if (process.argv.includes('-v')) {
  for (const e of built.elements) {
    const t = e.parts.reduce((m, p) => m + p.geometry.positions.length / 9, 0);
    console.log(`    ${e.kind.padEnd(8)} ${e.id.padEnd(28)} ${String(t).padStart(5)} tris`);
  }
  for (const r of built.rooms) console.log(`    room ${r.room.id.padEnd(16)} solid: ${[...r.members].join(', ')}`);
}
const all = [...warnings, ...built.warnings];
for (const w of all) console.log(`  warning: ${w}`);
process.exit(all.length ? 1 : 0);
