/**
 * The notes of the layers shown, on the house: the owner's on the home page and
 * a share link's on its page. The viewer is handed them as tags in their
 * layers' colours, a saved measurement's spanning both its ends, with a note
 * not saved yet among them and the opened one marked; it says which notes lost
 * their anchor, and gives each saved measurement's length.
 */

import { useEffect, useMemo, useState } from 'react'
import { measuredLength, type Note, type NoteLayer } from '@/lib/notes'
import { beginUiState, endUiState } from '@/lib/test/ui-state'
import type { Anchor, NoteTag, Viewer } from '../../../viewer/src/index'

/** The tag of the note being placed, until it is saved. */
export const DRAFT = 'draft'
/** The draft's tag once its layer is deleted under it. */
const NO_LAYER_COLOUR = '#888888'

/** A note not saved yet: a tap's anchor, or a measurement's near end and its far end. */
export interface Draft {
  anchor: Anchor
  farEnd: Anchor | null
  layerId: number
}

interface NotesOnHouseOptions {
  viewer: Viewer | null
  layers: readonly NoteLayer[]
  notes: readonly Note[]
  hidden: ReadonlySet<number>
  draft: Draft | null
  /** The tag of the note opened, or of the draft. */
  openTag: string | null
}

interface NotesOnHouse {
  /** The notes of the layers shown, in the API's order. */
  shown: Note[]
  /** The tags of the notes whose anchor went away. */
  lost: string[]
  /** Each saved measurement's length on the house as it now is; null when either end is lost. */
  lengths: Map<number, string | null>
}

export function useNotesOnHouse({ viewer, layers, notes, hidden, draft, openTag }: NotesOnHouseOptions): NotesOnHouse {
  const [lost, setLost] = useState<string[]>([])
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

  useEffect(() => {
    if (!viewer) return
    return viewer.on('noteslost', (ids) => setLost((prev) => (prev.join() === ids.join() ? prev : ids)))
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

  return { shown, lost, lengths }
}
