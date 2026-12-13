/**
 * Home page: the house viewer, under a header with the signed-in user's
 * dropdown.
 */

import { createFileRoute } from '@tanstack/react-router'
import { UserDropdown } from '@/components/layout/user-dropdown'
import { HouseView } from '@/components/house/house-view'

export const Route = createFileRoute('/')({
  component: HomePage,
})

function HomePage() {
  return (
    <>
      {/* Without the app shell the app draws its own header, and the
          template's auth specs look for the signed-in user's dropdown in it. */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b px-4">
        <h1 className="text-lg font-semibold">3DHouse</h1>
        <UserDropdown />
      </header>
      <main className="relative min-h-0 flex-1 overflow-hidden" data-testid="home.page">
        <HouseView />
      </main>
    </>
  )
}
