/**
 * A note's photos, in upload order. A closed note shows them as a strip of
 * thumbnails, an opened note one at a time with previous and next, and a click
 * on any of them opens the photo viewer at it. Where the photos are editable
 * each is deleted in the opened note, and more are taken from a phone's camera
 * or its library, several at once. Each photo goes in a request of its own,
 * answered once its copies are made, so photos together larger than one request
 * may carry all arrive.
 */

import { useRef, useState, type ChangeEvent } from 'react'
import { ChevronLeft, ChevronRight, ImagePlus, Trash2 } from 'lucide-react'
import { Button, ConfirmDialog, ProgressBar } from '@/components/primitives'
import { useConfirm } from '@/hooks/use-confirm'
import { useDeletePhotosByPhotoId, usePostNotesPhotosByNoteId } from '@/lib/api/generated/hooks'
import type { Note } from '@/lib/notes'
import { beginUiState, endUiState } from '@/lib/test/ui-state'
import { PhotoViewer } from './photo-viewer'

/** The thumbnails a closed note shows before a tile that counts the rest. */
const STRIP = 5

interface NotePhotosProps {
  note: Note
  open: boolean
  /** Photos are added and deleted: the owner's, not a share link's. */
  editable: boolean
}

export function NotePhotos({ note, open, editable }: NotePhotosProps) {
  const [index, setIndex] = useState(0)
  const [viewing, setViewing] = useState(false)
  const [adding, setAdding] = useState<{ done: number; total: number } | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const postPhoto = usePostNotesPhotosByNoteId()
  const deletePhoto = useDeletePhotosByPhotoId()
  const { confirm, confirmProps } = useConfirm()
  const photos = note.photos
  // A photo deleted at the end leaves the one before it shown.
  const shown = Math.min(index, photos.length - 1)
  const photo = photos[shown]

  const viewAt = (i: number) => {
    setIndex(i)
    setViewing(true)
  }

  // In test mode an upload is a `notes.photos.add` ui_state, ready with the
  // photos added in order and the count of those refused.
  const add = async (files: File[]) => {
    beginUiState('notes.photos.add')
    const first = photos.length
    const added: number[] = []
    setAdding({ done: 0, total: files.length })
    for (const [i, file] of files.entries()) {
      const body = new FormData()
      body.append('file', file)
      try {
        added.push((await postPhoto.mutateAsync({ path: { note_id: note.id }, body })).id)
      } catch {
        // The query client toasts the error; the other photos still go.
      }
      setAdding({ done: i + 1, total: files.length })
    }
    setAdding(null)
    if (added.length > 0) setIndex(first)
    endUiState('notes.photos.add', { note: note.id, photos: added, refused: files.length - added.length })
  }

  const choose = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    // The same photos can be chosen again.
    e.target.value = ''
    if (files.length > 0) void add(files)
  }

  const remove = async () => {
    const confirmed = await confirm({
      title: `Delete photo ${shown + 1} of “${note.title}”?`,
      description: 'It is deleted for good.',
      confirmText: 'Delete',
      destructive: true,
    })
    if (confirmed) deletePhoto.mutate({ path: { photo_id: photo.id } })
  }

  // The note keeps the photo the viewer was closed at.
  const viewer = photo && <PhotoViewer note={note} open={viewing} index={shown} onIndexChange={setIndex} onClose={() => setViewing(false)} />

  if (!open) {
    if (photos.length === 0) return null
    return (
      <>
        <ul className="flex flex-wrap gap-1" aria-label="Photos" data-testid="notes.note.thumbnails">
          {photos.slice(0, STRIP).map((p, i) => (
            <li key={p.id}>
              <button type="button" className="block cursor-pointer" aria-label={`Photo ${i + 1} of ${photos.length}`} onClick={() => viewAt(i)}>
                <img src={p.thumbnail_url} alt="" className="h-12 w-12 rounded object-cover" data-photo-id={p.id} />
              </button>
            </li>
          ))}
          {photos.length > STRIP && (
            <li>
              <button
                type="button"
                className="flex h-12 w-12 cursor-pointer items-center justify-center rounded bg-muted text-sm text-muted-foreground"
                aria-label={`Photos ${STRIP + 1} to ${photos.length}`}
                onClick={() => viewAt(STRIP)}
              >
                +{photos.length - STRIP}
              </button>
            </li>
          )}
        </ul>
        {viewer}
      </>
    )
  }

  return (
    <div className="space-y-2">
      {photo && (
        <figure className="space-y-1" data-testid="notes.note.photos">
          <button
            type="button"
            className="flex h-56 w-full cursor-zoom-in items-center justify-center overflow-hidden rounded bg-muted"
            onClick={() => setViewing(true)}
          >
            <img
              key={photo.id}
              src={photo.view_url}
              width={photo.width}
              height={photo.height}
              alt={`Photo ${shown + 1} of ${photos.length}`}
              className="h-full w-full object-contain"
              data-testid="notes.note.photo"
              data-photo-id={photo.id}
            />
          </button>
          <figcaption className="flex items-center gap-1 text-sm">
            <Button size="sm" variant="ghost" className="w-8 px-0" aria-label="Previous photo" disabled={shown === 0} onClick={() => setIndex(shown - 1)}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="text-muted-foreground" data-testid="notes.note.photo-position">
              {shown + 1} of {photos.length}
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="w-8 px-0"
              aria-label="Next photo"
              disabled={shown === photos.length - 1}
              onClick={() => setIndex(shown + 1)}
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
            {editable && (
              <Button size="sm" variant="ghost" className="ml-auto w-8 px-0" aria-label="Delete this photo" onClick={() => void remove()}>
                <Trash2 className="h-4 w-4" />
              </Button>
            )}
          </figcaption>
        </figure>
      )}
      {viewer}
      {editable && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              icon={<ImagePlus className="h-4 w-4" />}
              disabled={adding !== null}
              onClick={() => input.current!.click()}
            >
              Add photos
            </Button>
            {adding && (
              <div className="min-w-0 flex-1 space-y-1" role="status" data-testid="notes.note.photos.adding">
                <p className="text-xs text-muted-foreground">
                  Adding photo {Math.min(adding.done + 1, adding.total)} of {adding.total}
                </p>
                <ProgressBar size="sm" value={(adding.done / adding.total) * 100} />
              </div>
            )}
          </div>
          <input ref={input} type="file" accept="image/*" multiple className="hidden" onChange={choose} />
          <ConfirmDialog {...confirmProps} contentProps={{ 'data-testid': 'notes.photo.delete-confirm' }} />
        </>
      )}
    </div>
  )
}
