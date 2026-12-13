/**
 * The house the site shows: model/house.yaml at the repository's root and the
 * underlay drawings beside it. The build takes both in, so the site serves the
 * house of the commit it was built from.
 */

import houseYaml from '../../../model/house.yaml?raw'

/** The house file's path, as the toolbar names it when it reports a problem. */
export const HOUSE_SOURCE = 'model/house.yaml'

export { houseYaml }

const underlays = import.meta.glob<string>('../../../model/underlays/*', {
  query: '?url',
  import: 'default',
  eager: true,
})

/** URL of a file the house file names (an underlay image), or null when it does not exist. */
export function houseAssetUrl(path: string): string | null {
  return underlays[`../../../model/${path.replace(/^\.\//, '')}`] ?? null
}
