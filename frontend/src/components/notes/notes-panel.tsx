/**
 * The notes panel: the owner's layers and the notes of the layers shown, to the
 * right of the house on a wide screen and a drawer at the bottom on a phone.
 * It hands the viewer the shown notes as tags in their layers' colours, and
 * through the viewer's public API places a note where the owner taps, saves
 * the ruler's measurement as a note pinned at both ends, opens a note whose
 * tag is clicked, and flies the house to a note opened here.
 */

import { useEffect, useEffectEvent, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, MapPin, Ruler } from 'lucide-react'
import { Button } from '@/components/primitives'
import { useGetLayers, useGetNotes, usePostNotes, usePutNotesByNoteId } from '@/lib/api/generated/hooks'
import { approx, fromApiView, noteBody, toApiView, type Note } from '@/lib/notes'
import { useListLoadingInstrumentation } from '@/lib/test/query-instrumentation'
import { beginUiState, endUiState } from '@/lib/test/ui-state'
import { cn } from '@/lib/utils'
import type { Anchor, Measurement, NoteTag, PlaceResult, Vec3, Viewer, ViewerState } from '../../../viewer/src/index'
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

/** A note not saved yet: a tap's anchor, or a measurement's near end and its far end. */
interface Draft {
  anchor: Anchor
  farEnd: Anchor | null
  layerId: number
}

/** Why the ruler's measurement cannot be saved: which end pins to nothing, and why; null when both pin. */
function refusal(m: Measurement): string | null {
  const i = m.pins.findIndex((p) => p.anchor === null)
  const pin = m.pins[i]
  return pin && pin.anchor === null ? `Not saved. The ${i === 0 ? 'first' : 'second'} end: ${pin.message}.` : null
}

const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** A saved measurement's length on the house as it now is; null when either end is lost. */
function measuredLength(viewer: Viewer, near: Anchor, far: Anchor): string | null {
  const a = viewer.anchorPoint(near)
  const b = viewer.anchorPoint(far)
  return a && b ? approx(distance(a, b)) : null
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
  const [draft, setDraft] = useState<Draft | null>(null)
  const [lost, setLost] = useState<string[]>([])
  /** The measurement the ruler shows, and why it was not saved. */
  const [measured, setMeasured] = useState<Measurement | null>(null)
  const [measureMessage, setMeasureMessage] = useState<string | null>(null)
  /** The saved measurement being measured again. */
  const [remeasure, setRemeasure] = useState<number | null>(null)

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
    const tag = (id: string, anchor: Anchor, farEnd: Anchor | null, colour: string): NoteTag => (farEnd ? { id, anchor, farEnd, colour } : { id, anchor, colour })
    const list = shown.map((n) => tag(String(n.id), n.anchor, n.measurement?.far_end ?? null, colours.get(n.layer_id)!))
    if (draft) list.push(tag(DRAFT, draft.anchor, draft.farEnd, colours.get(draft.layerId) ?? NO_LAYER_COLOUR))
    return list
  }, [shown, colours, draft])
  const lengths = useMemo(
    () => new Map(viewer ? notes.flatMap((n) => (n.measurement ? [[n.id, measuredLength(viewer, n.anchor, n.measurement.far_end)] as const] : [])) : []),
    [viewer, notes],
  )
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
    stopMeasuring()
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

  /** Measuring a saved measurement again: the ruler, started afresh. */
  const startMeasuring = (noteId: number) => {
    setPlacing(null)
    setPlaceMessage(null)
    setDraft(null)
    setDrawerOpen(false)
    viewer!.setRuler(false)
    viewer!.setRuler(true)
    setRemeasure(noteId)
    setMeasureMessage(null)
  }

  const stopMeasuring = () => {
    setRemeasure(null)
    setMeasureMessage(null)
  }

  const saveMeasurement = () => {
    const [near, far] = measured!.pins
    if (near.anchor === null || far.anchor === null) {
      setMeasureMessage(refusal(measured!))
      return
    }
    viewer!.setRuler(false)
    setDraft({ anchor: near.anchor, farEnd: far.anchor, layerId: newNoteLayer.id })
    setDrawerOpen(true)
  }

  // In test mode each measurement the ruler shows is a `notes.measure` ui_state:
  // each end's anchor and point, or why it has none.
  const onMeasure = useEffectEvent((m: Measurement | null) => {
    setMeasured(m)
    if (remeasure === null) setMeasureMessage(null)
    if (!m) return
    beginUiState('notes.measure')
    endUiState('notes.measure', {
      pins: m.pins.map((p) => (p.anchor ? { anchor: p.anchor, point: p.point } : { anchor: null, reason: p.reason })),
      note: remeasure,
    })
    if (remeasure === null) return
    const [near, far] = m.pins
    if (near.anchor === null || far.anchor === null) {
      setMeasureMessage(refusal(m))
      return
    }
    // Measured again, the note keeps all but its two ends.
    const note = notes.find((n) => n.id === remeasure)
    stopMeasuring()
    viewer!.setRuler(false)
    setDrawerOpen(true)
    if (!note) return
    setOpenId(note.id)
    putNote.mutate({ path: { note_id: note.id }, body: { ...noteBody(note), anchor: near.anchor, measurement: { far_end: far.anchor } } })
  })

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
      setDraft({ anchor: result.anchor, farEnd: null, layerId: newNoteLayer.id })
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
    // Esc, or the ruler turned on, ends placing; Esc, or the ruler turned off, measuring again.
    if (placing && !state.placing) stopPlacing()
    if (remeasure !== null && !state.ruler) stopMeasuring()
  })

  useEffect(() => {
    if (!viewer) return
    const offs = [
      viewer.on('place', (result) => onPlace(result)),
      viewer.on('measure', (m) => onMeasure(m)),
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
    else if (note.measurement) viewer?.flyToMeasurement(note.anchor, note.measurement.far_end)
    else viewer?.flyToAnchor(note.anchor)
  }

  const create = async ({ layer_id, title, text, withView }: NoteValues) => {
    const view = withView ? toApiView(viewer!.currentView()) : null
    const measurement = draft!.farEnd ? { far_end: draft!.farEnd } : null
    const note = await postNote.mutateAsync({ body: { layer_id, title, text, anchor: draft!.anchor, view, measurement } })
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
        ) : remeasure !== null ? (
          <>
            <Ruler className="h-4 w-4 shrink-0" />
            <p className="flex-1 text-sm" role="status" data-testid="notes.measuring">
              {measureMessage ?? 'Measure it again: pick its two ends on the house'}
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                stopMeasuring()
                viewer?.setRuler(false)
              }}
            >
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
      {measured && remeasure === null && !placing && !draft && (
        <div className="flex items-center gap-2 border-b px-4 py-2" data-testid="notes.measure">
          <Ruler className="h-4 w-4 shrink-0" />
          <p className="flex-1 text-sm" role="status">
            {measureMessage ?? `The ruler shows ${approx(distance(measured.a, measured.b))}`}
          </p>
          <Button size="sm" variant="outline" disabled={layers.length === 0} onClick={saveMeasurement}>
            Save measurement
          </Button>
        </div>
      )}
      <div className={cn('min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:flex', drawerOpen ? 'flex' : 'hidden')}>
        <LayerList layers={layers} hidden={hidden} onShow={show} />
        {draft && (
          <section className="space-y-2 rounded-md border border-primary p-3">
            <h2 className="text-sm font-semibold">
              {draft.farEnd && viewer ? `New measurement, ${measuredLength(viewer, draft.anchor, draft.farEnd)}` : 'New note'}
            </h2>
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
              length={lengths.get(note.id) ?? null}
              onPlaceAgain={() => (note.measurement ? startMeasuring(note.id) : startPlacing(note.id))}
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
