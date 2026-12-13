/**
 * The owner's layers and notes as the API lists them, and what passes between
 * them and the viewer: a saved view in either shape, and a note as the body
 * that edits it.
 */

import type { SavedView } from '../../viewer/src/index'
import type {
  LayerListResponse_ce26938_LayerResponse,
  NoteListResponse_76fe0ad_NoteResponse,
  NoteListResponse_76fe0ad_SavedViewSchema,
  NoteUpdateRequest_76fe0ad,
} from '@/lib/api/generated/hooks'

export type Layer = LayerListResponse_ce26938_LayerResponse
export type Note = NoteListResponse_76fe0ad_NoteResponse
type ApiView = NoteListResponse_76fe0ad_SavedViewSchema

/** The viewer's current camera as the API stores it. */
export function toApiView(view: SavedView): ApiView {
  const [ex, ey, ez] = view.eye
  const [tx, ty, tz] = view.target
  return { eye: { x: ex, y: ey, z: ez }, target: { x: tx, y: ty, z: tz }, standing: view.standing }
}

/** A stored view as the viewer flies to it. */
export function fromApiView(view: ApiView): SavedView {
  const { eye, target } = view
  return { eye: [eye.x, eye.y, eye.z], target: [target.x, target.y, target.z], standing: view.standing }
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

/** "1 note", "2 notes". */
export function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}
