/**
 * The house viewer on model/house.yaml, with its toolbar and plan inset. The
 * viewer is a library (frontend/viewer/) and this is the site's page around it:
 * it hands the viewer its container, the parsed house and the underlays' URLs,
 * and hands the viewer to `onViewer` for the notes panel, null once disposed.
 */

import { useEffect, useRef } from 'react'
import { createViewer, parseHouse, type Viewer } from '../../../viewer/src/index'
import { createToolbar } from '../../../viewer/src/ui/toolbar'
import { createPlanInset } from '../../../viewer/src/ui/planInset'
import '../../../viewer/src/ui/ui.css'
import { HOUSE_SOURCE, houseAssetUrl, houseYaml } from '@/lib/house'
import { isTestMode } from '@/lib/config/test-mode'
import { beginUiState, endUiState } from '@/lib/test/ui-state'

interface HouseViewProps {
  onViewer: (viewer: Viewer | null) => void
}

export function HouseView({ onViewer }: HouseViewProps) {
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
    onViewer(viewer)

    let disposed = false
    void viewer.idle().then(() => {
      if (disposed) return
      endUiState('house.viewer', {
        levels: viewer.levels().length,
        rooms: viewer.rooms().length,
        warnings: problems.length,
      })
    })

    // In test mode each move of the view is a `house.view` ui_state, ready with
    // what the viewer shows once it has settled, so a spec points at a still house.
    let settling = false
    let pose = ''
    const settle = () => {
      if (settling) return
      settling = true
      beginUiState('house.view')
      void viewer.idle().then(() => {
        settling = false
        if (disposed) return
        const { room, level, ruler } = viewer.state()
        const { position, target } = viewer.camera()
        pose = JSON.stringify([position, target])
        endUiState('house.view', { room, level, ruler, position, target })
      })
    }
    const unsubscribe = isTestMode()
      ? [
          viewer.on('statechange', settle),
          viewer.on('camerachange', ({ position, target }) => {
            if (JSON.stringify([position, target]) !== pose) settle()
          }),
        ]
      : []

    return () => {
      disposed = true
      for (const off of unsubscribe) off()
      onViewer(null)
      inset.dispose()
      toolbar.dispose()
      viewer.dispose()
    }
  }, [onViewer])

  return (
    <>
      <div ref={viewerRef} className="absolute inset-0" data-testid="house.viewer" />
      <div ref={uiRef} className="pointer-events-none absolute inset-0" data-testid="house.viewer.ui" />
    </>
  )
}
