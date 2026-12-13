/**
 * Home page: the house viewer and the notes panel beside it, to its right on a
 * wide screen and a drawer below it on a phone, under a header with the
 * signed-in user's dropdown.
 */

import { useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { UserDropdown } from '@/components/layout/user-dropdown'
import { HouseView } from '@/components/house/house-view'
import { NotesPanel } from '@/components/notes/notes-panel'
import type { Viewer } from '../../viewer/src/index'

export const Route = createFileRoute('/')({
  component: HomePage,
})

function HomePage() {
  const [viewer, setViewer] = useState<Viewer | null>(null)
  return (
    <>
      {/* Without the app shell the app draws its own header, and the
          template's auth specs look for the signed-in user's dropdown in it. */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b px-4">
        <h1 className="text-lg font-semibold">3DHouse</h1>
        <UserDropdown />
      </header>
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row" data-testid="home.page">
        <div className="relative min-h-0 min-w-0 flex-1" data-testid="house.area">
          <HouseView onViewer={setViewer} />
        </div>
        <NotesPanel viewer={viewer} />
      </main>
    </>
  )
}
