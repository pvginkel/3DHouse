/**
 * The notes panel: the owner's layers and the notes of the layers shown, to the
 * right of the house on a wide screen and a drawer at the bottom on a phone.
 * It hands the viewer the shown notes as tags in their layers' colours, and
 * through the viewer's public API places a note where the owner taps, opens a
 * note whose tag is clicked, and flies the house to a note opened here.
 */

import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, MapPin } from 'lucide-react'
import { Button } from '@/components/primitives'
import { useGetLayers, useGetNotes, usePostNotes, usePutNotesByNoteId } from '@/lib/api/generated/hooks'
import { fromApiView, noteBody, toApiView, type Note } from '@/lib/notes'
import { useListLoadingInstrumentation } from '@/lib/test/query-instrumentation'
import { beginUiState, endUiState } from '@/lib/test/ui-state'
import { cn } from '@/lib/utils'
import type { Anchor, NoteTag, PlaceResult, Viewer, ViewerState } from '../../../viewer/src/index'
import { LayerList } from './layer-list'
import { NoteCard } from './note-card'
import { NoteForm, type NoteValues } from './note-form'

/** The tag of the note being placed, until it is saved. */
const DRAFT = 'draft'
/** The draft's tag once its layer is deleted under it. */
const NO_LAYER_COLOUR = '#888888'

/** What a tap on the house places: a new note, or a note placed again. */
interface Placing {
  noteId: number | null
}

export function NotesPanel({ viewer }: { viewer: Viewer | null }) {
  const layersQuery = useGetLayers()
  const notesQuery = useGetNotes()
  const postNote = usePostNotes()
  const putNote = usePutNotesByNoteId()
  const layers = useMemo(() => layersQuery.data?.layers ?? [], [layersQuery.data])
  const notes = useMemo(() => notesQuery.data?.notes ?? [], [notesQuery.data])
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set())
  const [openId, setOpenId] = useState<number | null>(null)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [placing, setPlacing] = useState<Placing | null>(null)
  const [placeMessage, setPlaceMessage] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ anchor: Anchor; layerId: number } | null>(null)
  const [lost, setLost] = useState<string[]>([])

  useListLoadingInstrumentation({
    scope: 'notes.layers',
    isLoading: layersQuery.isLoading,
    isFetching: layersQuery.isFetching,
    error: layersQuery.error,
    getReadyMetadata: () => ({ count: layers.length }),
  })
  useListLoadingInstrumentation({
    scope: 'notes.list',
    isLoading: notesQuery.isLoading,
    isFetching: notesQuery.isFetching,
    error: notesQuery.error,
    getReadyMetadata: () => ({ count: notes.length }),
  })

  const colours = useMemo(() => new Map(layers.map((l) => [l.id, l.colour])), [layers])
  const shown = useMemo(() => notes.filter((n) => colours.has(n.layer_id) && !hidden.has(n.layer_id)), [notes, colours, hidden])
  const tags = useMemo(() => {
    const list: NoteTag[] = shown.map((n) => ({ id: String(n.id), anchor: n.anchor, colour: colours.get(n.layer_id)! }))
    if (draft) list.push({ id: DRAFT, anchor: draft.anchor, colour: colours.get(draft.layerId) ?? NO_LAYER_COLOUR })
    return list
  }, [shown, colours, draft])
  const openTag = draft ? DRAFT : openId === null ? null : String(openId)
  /** A new note goes in the first layer shown. */
  const newNoteLayer = layers.find((l) => !hidden.has(l.id)) ?? layers[0]

  const show = (layerId: number, on: boolean) =>
    setHidden((prev) => {
      const next = new Set(prev)
      if (on) next.delete(layerId)
      else next.add(layerId)
      return next
    })

  const startPlacing = (noteId: number | null) => {
    beginUiState('notes.place')
    setPlacing({ noteId })
    setPlaceMessage(null)
    setDraft(null)
    // On a phone the house gets the whole page to tap on.
    setDrawerOpen(false)
    viewer!.setPlacing(true)
  }

  const stopPlacing = () => {
    setPlacing(null)
    setPlaceMessage(null)
    viewer?.setPlacing(false)
  }

  const onPlace = useEffectEvent((result: PlaceResult) => {
    if (!placing) return
    if (result.anchor === null) {
      endUiState('notes.place', { anchor: null, reason: result.reason })
      setPlaceMessage(result.message)
      return
    }
    endUiState('notes.place', { anchor: result.anchor, point: result.point, note: placing.noteId })
    stopPlacing()
    setDrawerOpen(true)
    if (placing.noteId === null) {
      setDraft({ anchor: result.anchor, layerId: newNoteLayer.id })
      return
    }
    // Placed again, the note keeps all but its anchor.
    const note = notes.find((n) => n.id === placing.noteId)
    if (!note) return
    setOpenId(note.id)
    putNote.mutate({ path: { note_id: note.id }, body: { ...noteBody(note), anchor: result.anchor } })
  })

  const onTag = useEffectEvent((id: string) => {
    if (id === DRAFT) return
    setOpenId(Number(id))
    setDrawerOpen(true)
  })

  const onState = useEffectEvent((state: ViewerState) => {
    // Esc, or the ruler turned on, ends placing.
    if (placing && !state.placing) stopPlacing()
  })

  useEffect(() => {
    if (!viewer) return
    const offs = [
      viewer.on('place', (result) => onPlace(result)),
      viewer.on('noteclick', (id) => onTag(id)),
      viewer.on('statechange', (state) => onState(state)),
      viewer.on('noteslost', (ids) => setLost((prev) => (prev.join() === ids.join() ? prev : ids))),
    ]
    return () => {
      for (const off of offs) off()
    }
  }, [viewer])

  // In test mode each hand-over is a `house.notes` ui_state: the tags drawn by
  // colour, the lost notes and the opened one.
  useEffect(() => {
    if (!viewer) return
    beginUiState('house.notes')
    viewer.setNotes(tags)
    viewer.setOpenNote(openTag)
    const lostIds = viewer.lostNotes()
    endUiState('house.notes', {
      tags: Object.fromEntries(tags.filter((t) => !lostIds.includes(t.id)).map((t) => [t.id, t.colour])),
      lost: lostIds,
      open: openTag,
    })
  }, [viewer, tags, openTag])

  const toggle = (note: Note) => {
    if (openId === note.id) {
      setOpenId(null)
      return
    }
    setOpenId(note.id)
    if (note.view) viewer?.flyToView(fromApiView(note.view))
    else viewer?.flyToAnchor(note.anchor)
  }

  const create = async ({ layer_id, title, text, withView }: NoteValues) => {
    const view = withView ? toApiView(viewer!.currentView()) : null
    const note = await postNote.mutateAsync({ body: { layer_id, title, text, anchor: draft!.anchor, view } })
    setDraft(null)
    setOpenId(note.id)
    show(layer_id, true)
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
        {placing ? (
          <>
            <MapPin className="h-4 w-4 shrink-0" />
            <p className="flex-1 text-sm" role="status" data-testid="notes.placing">
              {placeMessage ?? 'Click or tap the spot on the house where the note goes'}
            </p>
            <Button size="sm" variant="outline" onClick={stopPlacing}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            <h2 className="flex-1 font-semibold">
              Notes <span className="font-normal text-muted-foreground">{shown.length}</span>
            </h2>
            <Button size="sm" variant="primary" disabled={!viewer || layers.length === 0 || draft !== null} onClick={() => startPlacing(null)}>
              Place a note
            </Button>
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
          </>
        )}
      </div>
      <div className={cn('min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:flex', drawerOpen ? 'flex' : 'hidden')}>
        <LayerList layers={layers} hidden={hidden} onShow={show} />
        {draft && (
          <section className="space-y-2 rounded-md border border-primary p-3">
            <h2 className="text-sm font-semibold">New note</h2>
            <NoteForm
              formId="notes.note.new"
              layers={layers}
              initial={{ layer_id: draft.layerId, title: '', text: '' }}
              offerView
              submitText="Save note"
              onLayerChange={(layerId) => setDraft({ ...draft, layerId })}
              onSubmit={create}
              onCancel={() => setDraft(null)}
            />
          </section>
        )}
        <ul className="space-y-2" data-testid="notes.list">
          {shown.map((note) => (
            <NoteCard
              key={note.id}
              note={note}
              layers={layers}
              open={note.id === openId}
              lost={lost.includes(String(note.id))}
              onToggle={() => toggle(note)}
              onPlaceAgain={() => startPlacing(note.id)}
              currentView={() => viewer!.currentView()}
              onSaved={(layerId) => show(layerId, true)}
            />
          ))}
        </ul>
        {layers.length > 0 && shown.length === 0 && !draft && (
          <p className="text-sm text-muted-foreground">No notes in the layers shown. Place one on the house.</p>
        )}
      </div>
    </aside>
  )
}
