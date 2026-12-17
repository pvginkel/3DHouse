/**
 * The layers and notes as the API lists them, the owner's or a share link's,
 * and what passes between them and the viewer: a saved view in either shape, a
 * saved measurement's length, the flight to a note, and a note as the body
 * that edits it.
 */

import type { Anchor, SavedView, Vec3, Viewer } from '../../viewer/src/index'
import type {
  LayerListResponse_ce26938_LayerResponse,
  NoteListResponse_76fe0ad_NoteResponse,
  NoteListResponse_76fe0ad_SavedViewSchema,
  NoteUpdateRequest_76fe0ad,
} from '@/lib/api/generated/hooks'

export type Layer = LayerListResponse_ce26938_LayerResponse
/** A layer as its notes show it: the owner's, or one a share link covers. */
export type NoteLayer = Pick<Layer, 'id' | 'name' | 'colour'>
export type Note = NoteListResponse_76fe0ad_NoteResponse
type ApiView = NoteListResponse_76fe0ad_SavedViewSchema

/** The viewer's current camera as the API stores it. */
export function toApiView(view: SavedView): ApiView {
  const [ex, ey, ez] = view.eye
  const [tx, ty, tz] = view.target
  return { eye: { x: ex, y: ey, z: ez }, target: { x: tx, y: ty, z: tz }, standing: view.standing }
}

/** A stored view as the viewer flies to it. */
function fromApiView(view: ApiView): SavedView {
  const { eye, target } = view
  return { eye: [eye.x, eye.y, eye.z], target: [target.x, target.y, target.z], standing: view.standing }
}

/** Flies the house to a note: to its saved view, else to its measurement's two ends, else to its spot. */
export function flyToNote(viewer: Viewer, note: Note): void {
  if (note.view) viewer.flyToView(fromApiView(note.view))
  else if (note.measurement) viewer.flyToMeasurement(note.anchor, note.measurement.far_end)
  else viewer.flyToAnchor(note.anchor)
}

/** The note as listed, as the body of its edit: every change is made in it. */
export function noteBody(note: Note): NoteUpdateRequest_76fe0ad {
  const { layer_id, title, text, anchor, view, measurement } = note
  return { layer_id, title, text, anchor, view, measurement }
}

/** A length as the viewer shows one: approximate, in whole centimetres. */
export function approx(cm: number): string {
  return `≈ ${Math.round(cm)} cm`
}

export const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/** A saved measurement's length on the house as it now is; null when either end is lost. */
export function measuredLength(viewer: Viewer, near: Anchor, far: Anchor): string | null {
  const a = viewer.anchorPoint(near)
  const b = viewer.anchorPoint(far)
  return a && b ? approx(distance(a, b)) : null
}

/** "1 note", "2 notes". */
export function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}
