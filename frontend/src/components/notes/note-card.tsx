/**
 * A note in the panel. Its header opens it, which flies the house to it, and
 * closes it again; opened, it shows its text, its photos one at a time, its
 * saved view and what can be done with it. A saved measurement shows its
 * length. A note whose anchor went away says so, with the two ways out: place
 * it again, or measure it again, and delete it.
 */

import { useEffect, useRef, useState } from 'react'
import { Alert, Button, ConfirmDialog } from '@/components/primitives'
import { useConfirm } from '@/hooks/use-confirm'
import { useDeleteNotesByNoteId, usePutNotesByNoteId } from '@/lib/api/generated/hooks'
import { count, noteBody, toApiView, type Layer, type Note } from '@/lib/notes'
import { cn } from '@/lib/utils'
import type { SavedView } from '../../../viewer/src/index'
import { NoteForm } from './note-form'
import { NotePhotos } from './note-photos'

interface NoteCardProps {
  note: Note
  layers: Layer[]
  open: boolean
  lost: boolean
  /** A saved measurement's length on the house as it now is; null when lost or no measurement. */
  length: string | null
  onToggle: () => void
  /** Places the note again, or measures a saved measurement again. */
  onPlaceAgain: () => void
  /** The viewer's current camera, to save with the note. */
  currentView: () => SavedView
  /** The note was saved into a layer (edited). */
  onSaved: (layerId: number) => void
}

export function NoteCard({ note, layers, open, lost, length, onToggle, onPlaceAgain, currentView, onSaved }: NoteCardProps) {
  const [editing, setEditing] = useState(false)
  const putNote = usePutNotesByNoteId()
  const deleteNote = useDeleteNotesByNoteId()
  const { confirm, confirmProps } = useConfirm()
  const ref = useRef<HTMLLIElement>(null)
  const layer = layers.find((l) => l.id === note.layer_id)!
  const again = note.measurement ? 'Measure again' : 'Place again'

  // Opened from its tag, the note comes into view in the panel.
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [open])

  const setView = (view: Note['view']) => putNote.mutate({ path: { note_id: note.id }, body: { ...noteBody(note), view } })

  const remove = async () => {
    const confirmed = await confirm({
      title: `Delete the note “${note.title}”?`,
      description: note.photos.length === 0 ? 'It is deleted for good.' : `Its ${count(note.photos.length, 'photo')} are deleted with it.`,
      confirmText: 'Delete',
      destructive: true,
    })
    if (confirmed) deleteNote.mutate({ path: { note_id: note.id } })
  }

  return (
    <li
      ref={ref}
      className={cn('space-y-2 rounded-md border p-3', open && 'border-primary ring-1 ring-primary')}
      data-testid="notes.note"
      data-note-id={note.id}
      data-open={open}
    >
      <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full cursor-pointer items-center gap-2 text-left">
        <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: layer.colour }} />
        <span className="min-w-0 flex-1 truncate font-medium" data-testid="notes.note.title">
          {note.title}
        </span>
        {length && (
          <span className="shrink-0 text-sm tabular-nums" data-testid="notes.note.length">
            {length}
          </span>
        )}
        <span className="shrink-0 text-xs text-muted-foreground" data-testid="notes.note.layer">
          {layer.name}
        </span>
      </button>
      {lost && (
        <Alert
          variant="warning"
          title="Its anchor went away"
          testId="notes.note.lost"
          action={
            <div className="flex flex-col gap-1">
              <Button size="sm" variant="outline" onClick={onPlaceAgain}>
                {again}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void remove()}>
                Delete
              </Button>
            </div>
          }
        >
          {note.measurement ? 'An end it was pinned to is no longer on the house.' : 'The spot it was pinned to is no longer on the house.'}
        </Alert>
      )}
      {open && editing && (
        <NoteForm
          formId="notes.note.edit"
          layers={layers}
          initial={{ layer_id: note.layer_id, title: note.title, text: note.text }}
          offerView={false}
          submitText="Save"
          onSubmit={async ({ layer_id, title, text }) => {
            await putNote.mutateAsync({ path: { note_id: note.id }, body: { ...noteBody(note), layer_id, title, text } })
            setEditing(false)
            onSaved(layer_id)
          }}
          onCancel={() => setEditing(false)}
        />
      )}
      {!editing && note.text && (
        <p className={cn('whitespace-pre-wrap text-sm', !open && 'line-clamp-2 text-muted-foreground')} data-testid="notes.note.text">
          {note.text}
        </p>
      )}
      <NotePhotos note={note} open={open} onOpen={onToggle} />
      {open && !editing && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="notes.note.view">
            {note.view ? (
              <>
                <span className="text-muted-foreground">Opens at its saved view</span>
                <Button size="sm" variant="outline" onClick={() => setView(toApiView(currentView()))}>
                  Replace view
                </Button>
                <Button size="sm" variant="outline" onClick={() => setView(null)}>
                  Clear view
                </Button>
              </>
            ) : (
              <>
                <span className="text-muted-foreground">Opens at its spot</span>
                <Button size="sm" variant="outline" onClick={() => setView(toApiView(currentView()))}>
                  Save view
                </Button>
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              Edit
            </Button>
            {!lost && (
              <Button size="sm" variant="outline" onClick={onPlaceAgain}>
                {again}
              </Button>
            )}
            {!lost && (
              <Button size="sm" variant="outline" onClick={() => void remove()}>
                Delete
              </Button>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog {...confirmProps} contentProps={{ 'data-testid': 'notes.note.delete-confirm' }} />
    </li>
  )
}
