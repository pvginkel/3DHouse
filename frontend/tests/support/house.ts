/**
 * What the house page's specs share: the waits on the UI states the house and
 * the notes panel report, and the house's canvas, the panel and a note's card.
 */

import { expect, type Locator, type Page } from '@playwright/test'
import type { UiStateTestEvent } from '@/lib/test/test-events'
import { waitTestEvent } from './helpers'
import { getTestEventBuffer } from './helpers/test-events'

export type Vec3 = [number, number, number]

/** What the viewer shows once it has settled after the view moved. */
export interface View {
  room: string | null
  position: Vec3
  target: Vec3
}

/** The notes the page handed the house: the tags drawn by colour, the lost ones and the opened one. */
interface OnHouse {
  tags: Record<string, string>
  lost: string[]
  open: string | null
}

export async function uiState<T>(page: Page, scope: string, match: (m: T) => boolean = () => true, timeout = 15_000): Promise<T> {
  const event = await waitTestEvent<UiStateTestEvent>(
    page,
    'ui_state',
    (e) => e.scope === scope && e.phase === 'ready' && match(e.metadata as unknown as T),
    timeout,
  )
  return event.metadata as unknown as T
}

export const settled = (page: Page, match: (v: View) => boolean) => uiState<View>(page, 'house.view', match)
export const onHouse = (page: Page, match: (n: OnHouse) => boolean) => uiState<OnHouse>(page, 'house.notes', match)

/** Forgets the test events so far, so a wait matches only what the next action brings. */
export function freshEvents(page: Page): void {
  getTestEventBuffer(page).clear()
}

/** The page coordinates of an element's centre. */
export async function centre(locator: Locator): Promise<[number, number]> {
  const box = await locator.boundingBox()
  expect(box, 'the element is shown').not.toBeNull()
  return [box!.x + box!.width / 2, box!.y + box!.height / 2]
}

export function near(a: Vec3, b: Vec3, tolerance: number): boolean {
  return a.every((c, i) => Math.abs(c - b[i]) <= tolerance)
}

export const canvas = (page: Page) => page.getByTestId('house.viewer').locator('canvas')
export const panel = (page: Page) => page.getByTestId('notes.panel')
export const card = (page: Page, title: string) => panel(page).getByTestId('notes.note').filter({ hasText: title })
