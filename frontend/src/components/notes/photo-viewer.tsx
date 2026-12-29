/**
 * A note's photos large, in a dialog over the page: nearly the whole window, and
 * all of it on a phone, upright or on its side. A photo zooms and pans by the
 * gestures of `usePhotoGestures` and by the zoom buttons. The photos are stepped
 * through by a swipe, the arrow keys or the buttons at the sides. The close
 * button, Esc, a press beside the viewer and a photo pulled down close it.
 */

import { useRef, type ComponentProps, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react'
import { Dialog, DialogTitle } from '@/components/primitives'
import type { Note } from '@/lib/notes'
import { cn } from '@/lib/utils'
import { usePhotoGestures } from './use-photo-gestures'

interface PhotoViewerProps {
  note: Note
  open: boolean
  /** The photo shown, by its place in the note's order. */
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
}

export function PhotoViewer({ note, open, index, onIndexChange, onClose }: PhotoViewerProps) {
  const { photos } = note
  const step = (by: -1 | 1) => {
    if (photos[index + by]) onIndexChange(index + by)
  }

  // The house listens to the keys on the window, and would walk behind the photo.
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'ArrowLeft') step(-1)
    if (e.key === 'ArrowRight') step(1)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onClose}
      preventOutsideClose={false}
      // A phone on its side is as wide as a small window, but nowhere near as high.
      className={cn(
        'inset-0 m-auto h-dvh w-full max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 bg-black text-white outline-none',
        'md:[@media(min-height:32rem)]:h-[95dvh] md:[@media(min-height:32rem)]:w-[95vw] md:[@media(min-height:32rem)]:rounded-lg',
      )}
      contentProps={{
        'data-testid': 'notes.photo-viewer',
        'aria-describedby': undefined,
        onKeyDown,
        onEscapeKeyDown: (e) => e.stopPropagation(),
        // The viewer itself takes the focus, not its first button.
        onOpenAutoFocus: (e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement).focus()
        },
      }}
    >
      <DialogTitle className="sr-only">Photos of “{note.title}”</DialogTitle>
      <Photos photos={photos} index={index} onStep={step} onClose={onClose} />
    </Dialog>
  )
}

interface PhotosProps {
  photos: Note['photos']
  index: number
  onStep: (by: -1 | 1) => void
  onClose: () => void
}

/** The photos side by side, the one shown on the stage, and the buttons over it. */
function Photos({ photos, index, onStep, onClose }: PhotosProps) {
  const stage = useRef<HTMLDivElement>(null)
  const { id, width, height } = photos[index]
  const { look, zoomIn, zoomOut, handlers } = usePhotoGestures(stage, { photo: id, aspect: width / height, onStep, onClose })
  const { zoom, drag } = look
  const glide = look.glide && 'transition duration-200 motion-reduce:transition-none'

  return (
    <>
      <div ref={stage} className="absolute inset-0 touch-none select-none overflow-hidden" data-testid="notes.photo-viewer.stage" {...handlers}>
        <div className={cn('h-full', glide)} style={{ transform: `translateX(calc(${-index} * (100% + 1rem) + ${drag.x}px))` }}>
          {photos.map(
            (p, i) =>
              // The photos beside it are there for a swipe, and loaded by the time they are stepped to.
              Math.abs(i - index) <= 1 && (
                <img
                  key={p.id}
                  src={p.view_url}
                  alt={`Photo ${i + 1} of ${photos.length}`}
                  aria-hidden={i !== index}
                  draggable={false}
                  className={cn('absolute top-0 h-full w-full bg-contain bg-center bg-no-repeat object-contain', glide)}
                  style={{
                    left: `calc(${i} * (100% + 1rem))`,
                    // Its thumbnail, until it has loaded.
                    backgroundImage: `url(${p.thumbnail_url})`,
                    ...(i === index && {
                      transform: `translate(${zoom.x}px, ${zoom.y + drag.y}px) scale(${zoom.scale})`,
                      opacity: 1 - drag.y / 500,
                    }),
                  }}
                  data-photo-id={p.id}
                />
              ),
          )}
        </div>
      </div>
      {photos.length > 1 && (
        <p className="absolute left-3 top-3 flex h-10 items-center rounded-full bg-black/60 px-3 text-sm tabular-nums" aria-live="polite" data-testid="notes.photo-viewer.position">
          {index + 1} of {photos.length}
        </p>
      )}
      <div className="absolute right-3 top-3 flex gap-2">
        <ViewerButton aria-label="Zoom out" onClick={zoomOut}>
          <ZoomOut />
        </ViewerButton>
        <ViewerButton aria-label="Zoom in" onClick={zoomIn}>
          <ZoomIn />
        </ViewerButton>
        <ViewerButton aria-label="Close" onClick={onClose}>
          <X />
        </ViewerButton>
      </div>
      {index > 0 && (
        <ViewerButton aria-label="Previous photo" className="absolute left-3 top-1/2 -translate-y-1/2" onClick={() => onStep(-1)}>
          <ChevronLeft />
        </ViewerButton>
      )}
      {index < photos.length - 1 && (
        <ViewerButton aria-label="Next photo" className="absolute right-3 top-1/2 -translate-y-1/2" onClick={() => onStep(1)}>
          <ChevronRight />
        </ViewerButton>
      )}
    </>
  )
}

function ViewerButton({ className, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn('cursor-pointer rounded-full bg-black/60 p-2 text-white hover:bg-white/25 focus-visible:outline-2 focus-visible:outline-white', className)}
      {...props}
    />
  )
}
