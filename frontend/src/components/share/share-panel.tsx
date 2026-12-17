/**
 * A share link's notes panel, read-only: the link's layers, each shown or
 * hidden, and the notes of the layers shown with their photos, to the right of
 * the house on a wide screen and a drawer at the bottom on a phone. It hands the
 * viewer the shown notes as tags in their layers' colours, opens a note whose
 * tag is clicked, and flies the house to a note opened here. Nothing in it
 * writes.
 */

import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { Button } from '@/components/primitives'
import { LayerRow } from '@/components/notes/layer-list'
import { NoteCard } from '@/components/notes/note-card'
import { useNotesOnHouse } from '@/components/notes/use-notes-on-house'
import { flyToNote, type Note, type NoteLayer } from '@/lib/notes'
import { cn } from '@/lib/utils'
import type { Viewer } from '../../../viewer/src/index'

interface SharePanelProps {
  viewer: Viewer | null
  layers: NoteLayer[]
  notes: Note[]
}

export function SharePanel({ viewer, layers, notes }: SharePanelProps) {
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set())
  const [openId, setOpenId] = useState<number | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const openTag = openId === null ? null : String(openId)
  const { shown, lost, lengths } = useNotesOnHouse({ viewer, layers, notes, hidden, draft: null, openTag })

  useEffect(() => {
    if (!viewer) return
    return viewer.on('noteclick', (id) => {
      setOpenId(Number(id))
      setDrawerOpen(true)
    })
  }, [viewer])

  const show = (layerId: number, on: boolean) =>
    setHidden((prev) => {
      const next = new Set(prev)
      if (on) next.delete(layerId)
      else next.add(layerId)
      return next
    })

  const toggle = (note: Note) => {
    if (openId === note.id) {
      setOpenId(null)
      return
    }
    setOpenId(note.id)
    if (viewer) flyToNote(viewer, note)
  }

  return (
    <aside
      className={cn(
        'flex min-h-0 shrink-0 flex-col border-t bg-background md:h-auto md:w-96 md:border-l md:border-t-0',
        drawerOpen && 'h-1/2',
      )}
      aria-label="Notes"
      data-testid="notes.panel"
      data-drawer={drawerOpen ? 'open' : 'closed'}
    >
      <div className="flex min-h-12 items-center gap-2 border-b px-4 py-2">
        <h2 className="flex-1 font-semibold">
          Notes <span className="font-normal text-muted-foreground">{shown.length}</span>
        </h2>
        <Button
          size="sm"
          variant="ghost"
          className="w-8 px-0 md:hidden"
          aria-label={drawerOpen ? 'Hide the notes' : 'Show the notes'}
          aria-expanded={drawerOpen}
          onClick={() => setDrawerOpen((o) => !o)}
        >
          {drawerOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </Button>
      </div>
      <div className={cn('min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:flex', drawerOpen ? 'flex' : 'hidden')}>
        <section className="space-y-2" data-testid="notes.layers">
          <h2 className="text-sm font-semibold">Layers</h2>
          {layers.length === 0 && <p className="text-sm text-muted-foreground">This link shows no layers.</p>}
          <ul className="space-y-1">
            {layers.map((layer) => (
              <LayerRow key={layer.id} layer={layer} shown={!hidden.has(layer.id)} onShow={show} />
            ))}
          </ul>
        </section>
        <ul className="space-y-2" data-testid="notes.list">
          {shown.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              layers={layers}
              open={note.id === openId}
              lost={lost.includes(String(note.id))}
              onToggle={() => toggle(note)}
              length={lengths.get(note.id) ?? null}
            />
          ))}
        </ul>
        {layers.length > 0 && shown.length === 0 && <p className="text-sm text-muted-foreground">No notes in the layers shown.</p>}
      </div>
    </aside>
  )
}
