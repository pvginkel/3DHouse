/**
 * A share link's address, /s/<token>: public, since the token is the only way
 * in. The page asks for no login and never sends to one.
 */

import { createFileRoute } from '@tanstack/react-router'
import { SharePage } from '@/components/share/share-page'

export const Route = createFileRoute('/s/$token')({
  staticData: { public: true },
  component: ShareRoute,
})

function ShareRoute() {
  const { token } = Route.useParams()
  // A new link is a new page: nothing of the previous one's state stays.
  return <SharePage key={token} token={token} />
}
