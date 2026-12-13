/**
 * The house files, as text. Vite inlines them (`?raw`) and re-imports this module
 * when one changes or when model/house.yaml first appears, and main.ts accepts the
 * update and rebuilds the house without a page reload.
 */
const model = import.meta.glob<string>('../../../../model/house.yaml', { query: '?raw', import: 'default', eager: true });
const fixture = import.meta.glob<string>('../../fixtures/house.yaml', { query: '?raw', import: 'default', eager: true });

/** model/house.yaml, or null while it does not exist. */
export const modelYaml: string | null = Object.values(model)[0] ?? null;
/** frontend/viewer/fixtures/house.yaml: a small invented house for development. */
export const fixtureYaml: string = Object.values(fixture)[0] ?? '';

const assets = import.meta.glob<string>('../../../../model/underlays/*', { query: '?url', import: 'default', eager: true });

/** URL of a file under model/ (underlay images), or null when it does not exist. */
export function modelAssetUrl(path: string): string | null {
  return assets[`../../../../model/${path.replace(/^\.\//, '')}`] ?? null;
}
