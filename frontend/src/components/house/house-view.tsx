/**
 * The house viewer on model/house.yaml, with its toolbar and plan inset. The
 * viewer is a library (frontend/viewer/) and this is the site's page around it:
 * it hands the viewer its container, the parsed house and the underlays' URLs.
 */

import { useEffect, useRef } from 'react'
import { createViewer, parseHouse } from '../../../viewer/src/index'
import { createToolbar } from '../../../viewer/src/ui/toolbar'
import { createPlanInset } from '../../../viewer/src/ui/planInset'
import '../../../viewer/src/ui/ui.css'
import { HOUSE_SOURCE, houseAssetUrl, houseYaml } from '@/lib/house'
import { beginUiState, endUiState } from '@/lib/test/ui-state'

export function HouseView() {
  const viewerRef = useRef<HTMLDivElement>(null)
  const uiRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    beginUiState('house.viewer')
    // A house file the parser cannot use throws, and the route shows the error.
    const { house, warnings } = parseHouse(houseYaml)
    const viewer = createViewer(viewerRef.current!, house, { assetUrl: houseAssetUrl })
    // The toolbar fills its container, so the plan inset is added after it.
    const toolbar = createToolbar(uiRef.current!, viewer)
    const inset = createPlanInset(uiRef.current!, viewer)
    const problems = [...warnings, ...viewer.warnings()]
    toolbar.showProblems(null, problems, HOUSE_SOURCE)

    let disposed = false
    void viewer.idle().then(() => {
      if (disposed) return
      endUiState('house.viewer', {
        levels: viewer.levels().length,
        rooms: viewer.rooms().length,
        warnings: problems.length,
      })
    })
    return () => {
      disposed = true
      inset.dispose()
      toolbar.dispose()
      viewer.dispose()
    }
  }, [])

  return (
    <>
      <div ref={viewerRef} className="absolute inset-0" data-testid="house.viewer" />
      <div ref={uiRef} className="pointer-events-none absolute inset-0" data-testid="house.viewer.ui" />
    </>
  )
}
