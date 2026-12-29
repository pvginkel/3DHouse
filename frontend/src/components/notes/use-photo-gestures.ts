/**
 * What the fingers, the mouse and the wheel do to a photo that fills a stage.
 * Two fingers zoom and move it, the photo staying under them; the wheel and a
 * double tap or click zoom it about their point; a drag moves a zoomed photo.
 * A drag of a whole photo steps to the one beside it, sideways, or closes it,
 * down.
 */

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'

/** A point on the stage, from its middle, in pixels. */
interface Point {
  x: number
  y: number
}

/** How far the photo is zoomed, 1 being whole, and where its middle is. */
interface Zoom extends Point {
  scale: number
}

interface Look {
  zoom: Zoom
  /** How far a whole photo is dragged, sideways or down. */
  drag: Point
  /** The photo glides to this look; under the fingers and the wheel it is there at once. */
  glide: boolean
}

const WHOLE: Look = { zoom: { scale: 1, x: 0, y: 0 }, drag: { x: 0, y: 0 }, glide: true }

/** On a phone, some two pixels of the screen's width to one of the server's view copy. */
const MAX_SCALE = 8
/** What a double tap zooms to, and what a press of a zoom button zooms by. */
const TAP_SCALE = 2.5
const BUTTON_FACTOR = 1.6
/** A pointer that moves less is a tap, in pixels. */
const SLOP = 8
/** Two taps this close, in milliseconds and pixels, are a double tap. */
const DOUBLE_TAP = { time: 300, distance: 30 }
/** A whole photo dragged this far steps or closes, in pixels. */
const STEP_DRAG = 50
const CLOSE_DRAG = 100

const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const between = (v: number, limit: number) => Math.min(Math.max(v, -limit), limit)

/** The fingers down, or the mouse: the middle of the first two and how far apart they are. */
function grip(points: Point[]): { middle: Point; spread: number | null } {
  const [a, b] = points
  return b ? { middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, spread: apart(a, b) } : { middle: a, spread: null }
}

interface Gesture {
  pointers: Map<number, Point>
  /** The zoom and the grip when the last pointer came down or went up: a move is worked out from here. */
  zoom: Zoom
  middle: Point
  spread: number | null
  /** What the drag does, once it has moved: until then it may be a tap. */
  drag: 'pan' | 'step' | 'close' | null
  /** Two fingers have been down: what is left of the gesture neither steps nor closes, and is no tap. */
  pinched: boolean
}

interface PhotoGestures {
  /** The photo on the stage, by its id: each starts whole, also one come back to. */
  photo: number
  /** The photo's width over its height. */
  aspect: number
  onStep: (by: -1 | 1) => void
  onClose: () => void
}

export function usePhotoGestures(stage: RefObject<HTMLDivElement | null>, { photo, aspect, onStep, onClose }: PhotoGestures) {
  const [look, setLook] = useState(WHOLE)
  const [shown, setShown] = useState(photo)
  // The look as last set: pointer events come faster than renders.
  const latest = useRef(WHOLE)
  if (shown !== photo) {
    setShown(photo)
    setLook(WHOLE)
  }
  useLayoutEffect(() => {
    latest.current = WHOLE
  }, [photo])
  const gesture = useRef<Gesture | null>(null)
  const lastTap = useRef<{ time: number; at: Point } | null>(null)

  const show = (next: Look) => {
    latest.current = next
    setLook(next)
  }

  /** The zoom with `scale` in range, and the photo moved no further than its edges reach the stage's. */
  const held = ({ scale, x, y }: Zoom): Zoom => {
    const { clientWidth: width, clientHeight: height } = stage.current!
    const s = Math.min(Math.max(scale, 1), MAX_SCALE)
    const fitted = Math.min(width, height * aspect)
    return { scale: s, x: between(x, Math.max(fitted * s - width, 0) / 2), y: between(y, Math.max((fitted / aspect) * s - height, 0) / 2) }
  }

  /** Zooms by a factor from a zoom, what was at `from` coming to stand at `to`. */
  const zoomed = (zoom: Zoom, factor: number, from: Point, to: Point): Zoom => {
    const scale = Math.min(Math.max(zoom.scale * factor, 1), MAX_SCALE)
    const by = scale / zoom.scale
    return held({ scale, x: to.x - (from.x - zoom.x) * by, y: to.y - (from.y - zoom.y) * by })
  }

  const point = (e: { clientX: number; clientY: number }): Point => {
    const { left, top, width, height } = stage.current!.getBoundingClientRect()
    return { x: e.clientX - left - width / 2, y: e.clientY - top - height / 2 }
  }

  const zoomAbout = (factor: number, at: Point, glide: boolean) => show({ ...WHOLE, zoom: zoomed(latest.current.zoom, factor, at, at), glide })

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const pointers = (gesture.current?.pointers ?? new Map<number, Point>()).set(e.pointerId, point(e))
    const pinched = pointers.size > 1
    const { zoom } = latest.current
    gesture.current = { pointers, zoom, ...grip([...pointers.values()]), drag: null, pinched }
    show({ ...WHOLE, zoom, glide: false })
  }

  const onPointerMove = (e: PointerEvent) => {
    const g = gesture.current
    if (!g?.pointers.has(e.pointerId)) return
    g.pointers.set(e.pointerId, point(e))
    const { middle, spread } = grip([...g.pointers.values()])
    const moved = { x: middle.x - g.middle.x, y: middle.y - g.middle.y }
    if (g.drag === null && Math.hypot(moved.x, moved.y) >= SLOP) {
      g.drag = g.zoom.scale > 1 || g.pinched ? 'pan' : Math.abs(moved.x) > Math.abs(moved.y) ? 'step' : 'close'
    }
    if (g.drag === 'step') show({ zoom: g.zoom, drag: { x: moved.x, y: 0 }, glide: false })
    else if (g.drag === 'close') show({ zoom: g.zoom, drag: { x: 0, y: Math.max(moved.y, 0) }, glide: false })
    else show({ ...WHOLE, zoom: zoomed(g.zoom, spread && g.spread ? spread / g.spread : 1, g.middle, middle), glide: false })
  }

  const onPointerUp = (e: PointerEvent) => {
    const g = gesture.current
    if (!g?.pointers.delete(e.pointerId)) return
    const { zoom, drag } = latest.current
    if (g.pointers.size > 0) {
      // The fingers still down go on from here.
      gesture.current = { ...g, zoom, ...grip([...g.pointers.values()]), drag: null, pinched: true }
      return
    }
    gesture.current = null
    show({ ...WHOLE, zoom })
    if (e.type === 'pointercancel') return
    if (g.drag === 'step' && Math.abs(drag.x) > STEP_DRAG) onStep(drag.x > 0 ? -1 : 1)
    else if (g.drag === 'close' && drag.y > CLOSE_DRAG) onClose()
    else if (g.drag === null && !g.pinched) tap(point(e), e.timeStamp)
  }

  const tap = (at: Point, time: number) => {
    const last = lastTap.current
    if (!last || time - last.time > DOUBLE_TAP.time || apart(at, last.at) > DOUBLE_TAP.distance) {
      lastTap.current = { time, at }
      return
    }
    lastTap.current = null
    if (latest.current.zoom.scale > 1) show(WHOLE)
    else zoomAbout(TAP_SCALE, at, true)
  }

  const onWheel = useEffectEvent((e: WheelEvent) => {
    e.preventDefault()
    // A trackpad's pinch comes as a wheel with ctrl held, in far smaller steps.
    zoomAbout(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), point(e), false)
  })
  // On a stage that changes size, as on a phone turned on its side, the photo is held to the new edges.
  const onResize = useEffectEvent(() => show({ ...latest.current, zoom: held(latest.current.zoom) }))
  useEffect(() => {
    const element = stage.current!
    const wheel = (e: WheelEvent) => onWheel(e)
    const resized = new ResizeObserver(() => onResize())
    // React's own wheel listener is passive, and could not keep a trackpad's pinch from zooming the page.
    element.addEventListener('wheel', wheel, { passive: false })
    resized.observe(element)
    return () => {
      element.removeEventListener('wheel', wheel)
      resized.disconnect()
    }
  }, [stage])

  return {
    look,
    zoomIn: () => zoomAbout(BUTTON_FACTOR, { x: 0, y: 0 }, true),
    zoomOut: () => zoomAbout(1 / BUTTON_FACTOR, { x: 0, y: 0 }, true),
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp },
  }
}
