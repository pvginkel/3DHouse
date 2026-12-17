/**
 * A share link's page: the house with the viewer's toolbar and plan inset, and
 * beside it the link's layers and their notes, read-only. Everything on it is
 * read through the link's token, so whoever opens the link, signed in or not,
 * the owner included, sees the same page. A token that opens nothing, unknown,
 * expired or deleted, gets the page saying the link does not work.
 */

import { useState } from 'react'
import { HouseView } from '@/components/house/house-view'
import { useGetShareByToken } from '@/lib/api/generated/hooks'
import { useListLoadingInstrumentation } from '@/lib/test/query-instrumentation'
import { is404Error } from '@/lib/utils/error-parsing'
import type { Viewer } from '../../../viewer/src/index'
import { SharePanel } from './share-panel'

export function SharePage({ token }: { token: string }) {
  const [viewer, setViewer] = useState<Viewer | null>(null)
  // The token's API answers 404 for whatever it does not open; any other
  // failure the route shows.
  const share = useGetShareByToken({ path: { token } }, { throwOnError: (error) => !is404Error(error) })

  // In test mode the share's loading is a `share` list_loading, ready with
  // the counts of its layers and notes.
  useListLoadingInstrumentation({
    scope: 'share',
    isLoading: share.isLoading,
    isFetching: share.isFetching,
    error: share.error,
    getReadyMetadata: () => ({ layers: share.data?.layers.length, notes: share.data?.notes.length }),
  })

  if (share.error) return <LinkNotWorking />
  if (!share.data) return <div className="flex-1" data-testid="share.loading" />
  return (
    <>
      <header className="flex h-14 shrink-0 items-center border-b px-4">
        <h1 className="text-lg font-semibold">3DHouse</h1>
      </header>
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row" data-testid="share.page">
        <div className="relative min-h-0 min-w-0 flex-1" data-testid="house.area">
          <HouseView onViewer={setViewer} />
        </div>
        <SharePanel viewer={viewer} layers={share.data.layers} notes={share.data.notes} />
      </main>
    </>
  )
}

/** What a token that opens nothing shows: none of the house, and no login asked for. */
function LinkNotWorking() {
  return (
    <main className="flex flex-1 items-center justify-center p-4" data-testid="share.not-found">
      <div className="flex max-w-md flex-col items-center gap-2 rounded-lg border border-border bg-card p-8 text-center">
        <h1 className="text-lg font-semibold">This link does not work</h1>
        <p className="text-sm text-muted-foreground">It may have expired or been deleted. Ask whoever sent it for a new one.</p>
      </div>
    </main>
  )
}
