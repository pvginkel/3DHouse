/**
 * The notes panel beside the house: the owner's layers, notes placed by a click
 * or a tap on the house, opened from their tags and flown to from the panel,
 * their saved views, and the alert of a note whose anchor went away; on a
 * desktop and on an emulated phone, where the panel is a drawer at the bottom.
 * Input is real, the mouse and the touchscreen on the canvas. The spec reads
 * what the house shows from the `house.notes`, `notes.place` and `house.view`
 * test events, and what is stored from the owner's own API. The rooms it stands
 * in are picked by rule from model/house.yaml as written.
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { devices, type Locator, type Page } from '@playwright/test'
import YAML from 'yaml'
import type { UiStateTestEvent } from '@/lib/test/test-events'
import type { Layer, Note } from '@/lib/notes'
import { test, expect } from '../support/fixtures'
import { makeUnique, waitForListLoading, waitForUiState, waitTestEvent } from '../support/helpers'
import { getTestEventBuffer } from '../support/helpers/test-events'

interface HouseFile {
  rooms: { id: string; name?: string; level: string; outdoor?: boolean; outline: [number, number][] }[]
}

const housePath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../model/house.yaml')
const houseText = readFileSync(housePath, 'utf8')
const house = YAML.parse(houseText) as HouseFile & Record<string, unknown>
/** The ids of every element a note can be pinned to: walls, openings, slabs and roofs. */
const elementIds = new Set<string>()
const collect = (v: unknown): void => {
  if (Array.isArray(v)) v.forEach(collect)
  else if (v && typeof v === 'object') {
    const id = (v as { id?: unknown }).id
    if (typeof id === 'string') elementIds.add(id)
    Object.values(v).forEach(collect)
  }
}
collect([house.walls, house.openings, house.slabs, house.roofs])
/** The room to place notes from: the living room, else the first indoor room. */
const room =
  house.rooms.find((r) => !r.outdoor && /woon|wonen|living/i.test(r.id)) ??
  house.rooms.find((r) => !r.outdoor)!
/** Another room on its level: the largest indoor one. */
const otherRoom = house.rooms
  .filter((r) => r.level === room.level && !r.outdoor && r !== room)
  .sort((a, b) => bboxArea(b) - bboxArea(a))[0]

function bboxArea(r: HouseFile['rooms'][number]): number {
  const xs = r.outline.map((p) => p[0])
  const ys = r.outline.map((p) => p[1])
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))
}

/** An invented image, one grey pixel, as a PNG. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==', 'base64')

type Vec3 = [number, number, number]
type Anchor = Note['anchor']

/** What the viewer shows once it has settled after the view moved. */
interface View {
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

/** A tap in placing mode: the anchor placed and its point, or why none. */
interface Placed {
  anchor: Anchor | null
  point?: Vec3
  reason?: string
}

async function uiState<T>(page: Page, scope: string, match: (m: T) => boolean = () => true): Promise<T> {
  const event = await waitTestEvent<UiStateTestEvent>(
    page,
    'ui_state',
    (e) => e.scope === scope && e.phase === 'ready' && match(e.metadata as unknown as T),
    15_000,
  )
  return event.metadata as unknown as T
}

const settled = (page: Page, match: (v: View) => boolean) => uiState<View>(page, 'house.view', match)
const onHouse = (page: Page, match: (n: OnHouse) => boolean) => uiState<OnHouse>(page, 'house.notes', match)

/** Forgets the test events so far, so a wait matches only what the next action brings. */
function freshEvents(page: Page): void {
  getTestEventBuffer(page).clear()
}

async function makeLayer(page: Page, colour: string): Promise<Layer> {
  const response = await page.request.post('/api/layers', { data: { name: makeUnique('Layer'), colour } })
  expect(response.status()).toBe(201)
  return (await response.json()) as Layer
}

async function storedNotes(page: Page): Promise<Note[]> {
  return ((await (await page.request.get('/api/notes')).json()) as { notes: Note[] }).notes
}

async function storedNote(page: Page, id: number): Promise<Note | undefined> {
  return (await storedNotes(page)).find((n) => n.id === id)
}

/** Opens the home page and waits for the house and the notes. */
async function openHome(page: Page): Promise<void> {
  await page.goto('/')
  await waitForUiState(page, 'house.viewer', 'ready', 60_000)
  await waitForListLoading(page, 'notes.list', 'ready')
}

/** Steps into a room with the toolbar, behind its menu on a phone, and waits until the viewer has settled there. */
async function enterRoom(page: Page, id: string, touch = false): Promise<View> {
  if (touch) await page.getByRole('button', { name: 'Menu' }).tap()
  await page.getByRole('combobox', { name: 'Go to a room' }).selectOption(id)
  return settled(page, (v) => v.room === id)
}

/** The page coordinates of an element's centre. */
async function centre(locator: Locator): Promise<[number, number]> {
  const box = await locator.boundingBox()
  expect(box, 'the element is shown').not.toBeNull()
  return [box!.x + box!.width / 2, box!.y + box!.height / 2]
}

const canvas = (page: Page) => page.getByTestId('house.viewer').locator('canvas')
const panel = (page: Page) => page.getByTestId('notes.panel')
const card = (page: Page, title: string) => panel(page).getByTestId('notes.note').filter({ hasText: title })

/**
 * Taps the middle of the house with the mouse or the touchscreen, in placing
 * mode, and returns what it placed. A tag placed there stands in the middle
 * whatever size the canvas takes, as long as the camera stays.
 */
async function tapHouse(page: Page, touch: boolean): Promise<Placed> {
  freshEvents(page)
  const [x, y] = await centre(canvas(page))
  if (touch) await page.touchscreen.tap(x, y)
  else await page.mouse.click(x, y)
  return uiState<Placed>(page, 'notes.place')
}

/** Places a new note in the middle of the house, into a layer: the note as stored, and the point placed. */
async function placeNote(page: Page, layer: Layer, title: string, opts: { touch?: boolean; text?: string } = {}): Promise<{ note: Note; point: Vec3 }> {
  const touch = opts.touch ?? false
  await (touch ? panel(page).getByRole('button', { name: 'Place a note' }).tap() : panel(page).getByRole('button', { name: 'Place a note' }).click())
  await expect(panel(page).getByTestId('notes.placing')).toHaveText('Click or tap the spot on the house where the note goes')
  const placed = await tapHouse(page, touch)
  expect(placed.anchor, `the middle of the house in ${room.id} takes a note`).not.toBeNull()
  expect(elementIds.has(placed.anchor!.element), `${placed.anchor!.element} is an element of model/house.yaml`).toBe(true)

  const form = panel(page).getByTestId('notes.note.new')
  await form.getByLabel('Layer').selectOption(String(layer.id))
  await form.getByLabel('Title').fill(title)
  await form.getByLabel('Text').fill(opts.text ?? '')
  await form.getByRole('button', { name: 'Save note' }).click()
  await waitTestEvent(page, 'form', (e: { formId?: string; phase?: string }) => e.formId === 'notes.note.new' && e.phase === 'success')
  await expect(card(page, title)).toHaveAttribute('data-open', 'true')

  const note = (await storedNotes(page)).find((n) => n.title === title)!
  expect(note).toMatchObject({ layer_id: layer.id, anchor: placed.anchor, view: null, measurement: null, text: opts.text ?? '' })
  return { note, point: placed.point! }
}

/** Each test starts with no layers, and so no notes, in its worker's database. */
async function clearLayers(page: Page): Promise<void> {
  for (const layer of ((await (await page.request.get('/api/layers')).json()) as { layers: Layer[] }).layers) {
    expect((await page.request.delete(`/api/layers/${layer.id}`)).status()).toBe(204)
  }
}

test.describe('Notes panel', () => {
  test.beforeEach(async ({ page, auth }) => {
    await auth.createSession({ name: 'The Owner', roles: ['admin'] })
    await clearLayers(page)
  })

  test('makes, renames, recolours, hides, shows and deletes a layer', async ({ page }) => {
    await openHome(page)
    const layers = panel(page).getByTestId('notes.layers')
    const name = makeUnique('Lekkage')

    await layers.getByRole('button', { name: 'New layer' }).click()
    const form = layers.getByTestId('notes.layer.new')
    await form.getByLabel('Name').fill(name)
    await form.getByLabel('Colour').fill('#2f80ed')
    await form.getByRole('button', { name: 'Make layer' }).click()
    const row = layers.getByTestId('notes.layer').filter({ hasText: name })
    await expect(row).toBeVisible()
    let layer = (await (await page.request.get('/api/layers')).json()).layers.find((l: Layer) => l.name === name) as Layer
    expect(layer.colour).toBe('#2f80ed')

    // Renamed and recoloured.
    const renamed = makeUnique('Vocht')
    await row.getByRole('button', { name: `Edit ${name}` }).click()
    const edit = layers.getByTestId('notes.layer.edit')
    await edit.getByLabel('Name').fill(renamed)
    await edit.getByLabel('Colour').fill('#27ae60')
    await edit.getByRole('button', { name: 'Save' }).click()
    const renamedRow = layers.getByTestId('notes.layer').filter({ hasText: renamed })
    await expect(renamedRow).toBeVisible()
    await expect(renamedRow.getByTestId('notes.layer.colour')).toHaveCSS('background-color', 'rgb(39, 174, 96)')
    layer = (await (await page.request.get('/api/layers')).json()).layers.find((l: Layer) => l.id === layer.id) as Layer
    expect(layer).toMatchObject({ name: renamed, colour: '#27ae60' })

    // A note in it, with a photo, drawn in its colour.
    await enterRoom(page, room.id)
    const title = makeUnique('Vochtplek')
    const { note } = await placeNote(page, layer, title)
    await onHouse(page, (n) => n.tags[note.id] === '#27ae60')
    const upload = await page.request.post(`/api/notes/${note.id}/photos`, {
      multipart: { file: { name: 'invented.png', mimeType: 'image/png', buffer: PIXEL } },
    })
    expect(upload.status()).toBe(201)

    // Hidden, its tags leave the house and its notes the panel; shown, they come back.
    freshEvents(page)
    await renamedRow.getByRole('checkbox', { name: `Show ${renamed}` }).uncheck()
    await onHouse(page, (n) => !(String(note.id) in n.tags))
    await expect(card(page, title)).toHaveCount(0)
    freshEvents(page)
    await renamedRow.getByRole('checkbox', { name: `Show ${renamed}` }).check()
    await onHouse(page, (n) => n.tags[note.id] === '#27ae60')
    await expect(card(page, title)).toBeVisible()

    // Deleted with its note and photo, after a confirmation that counts them.
    freshEvents(page)
    await page.reload()
    await waitForListLoading(page, 'notes.layers', 'ready')
    await layers.getByTestId('notes.layer').filter({ hasText: renamed }).getByRole('button', { name: `Delete ${renamed}` }).click()
    const confirm = page.getByTestId('notes.layer.delete-confirm')
    await expect(confirm).toContainText(`Delete the layer “${renamed}”?`)
    await expect(confirm).toContainText('Its 1 note and 1 photo are deleted with it.')
    await confirm.getByRole('button', { name: 'Delete' }).click()
    await expect(layers.getByTestId('notes.layer').filter({ hasText: renamed })).toHaveCount(0)
    await expect(card(page, title)).toHaveCount(0)
    const stored = (await (await page.request.get('/api/layers')).json()).layers as Layer[]
    expect(stored.map((l) => l.id)).not.toContain(layer.id)
    expect(await storedNote(page, note.id)).toBeUndefined()
  })

  test('places a note by clicking the house, opens it from its tag and flies to it from the panel', async ({ page }) => {
    const layer = await makeLayer(page, '#d64545')
    await openHome(page)

    // In the overview a click on the sky beside the house places nothing, and
    // says why; Cancel ends placing, and so does Esc.
    const placeButton = panel(page).getByRole('button', { name: 'Place a note' })
    const status = panel(page).getByTestId('notes.placing')
    await placeButton.click()
    freshEvents(page)
    const box = (await canvas(page).boundingBox())!
    await page.mouse.click(box.x + box.width - 8, box.y + 90)
    expect(await uiState<Placed>(page, 'notes.place')).toEqual({ anchor: null, reason: 'nothing' })
    await expect(status).toHaveText('Nothing here to place a note on')
    await panel(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(status).toHaveCount(0)
    await placeButton.click()
    await expect(status).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(status).toHaveCount(0)
    await expect(placeButton).toBeEnabled()

    await enterRoom(page, room.id)
    const title = makeUnique('Scheur')
    const { note, point } = await placeNote(page, layer, title, { text: 'Haarscheur boven het raam' })
    await onHouse(page, (n) => n.tags[note.id] === layer.colour && n.open === String(note.id))
    await expect(card(page, title).getByTestId('notes.note.text')).toHaveText('Haarscheur boven het raam')
    await expect(card(page, title).getByTestId('notes.note.layer')).toHaveText(layer.name)

    // Closed in the panel, it opens again from its tag, which stands where the click placed it.
    freshEvents(page)
    await card(page, title).getByRole('button', { name: title }).click()
    await expect(card(page, title)).toHaveAttribute('data-open', 'false')
    await onHouse(page, (n) => n.open === null)
    freshEvents(page)
    await page.mouse.click(...(await centre(canvas(page))))
    await expect(card(page, title)).toHaveAttribute('data-open', 'true')
    await expect(card(page, title)).toBeInViewport()
    await onHouse(page, (n) => n.open === String(note.id))

    // From the overview, opening it in the panel flies the house to its spot, its tag marked.
    await page.getByRole('button', { name: 'Overview' }).click()
    await settled(page, (v) => v.room === null)
    await card(page, title).getByRole('button', { name: title }).click()
    await expect(card(page, title)).toHaveAttribute('data-open', 'false')
    freshEvents(page)
    await card(page, title).getByRole('button', { name: title }).click()
    await settled(page, (v) => v.room === null && near(v.target, point, 1))
    await onHouse(page, (n) => n.open === String(note.id))
  })

  test("saves a note's view, flies back to it, replaces it and clears it", async ({ page }) => {
    const layer = await makeLayer(page, '#9b51e0')
    await openHome(page)
    const standing = await enterRoom(page, room.id)
    const title = makeUnique('Lekkage')
    const { note } = await placeNote(page, layer, title)
    const open = card(page, title)
    await expect(open.getByTestId('notes.note.view')).toContainText('Opens at its spot')

    await open.getByRole('button', { name: 'Save view' }).click()
    await expect(open.getByTestId('notes.note.view')).toContainText('Opens at its saved view')
    const saved = (await storedNote(page, note.id))!.view!
    expect(saved.standing).toBe(true)
    expect(near(xyz(saved.eye), standing.position, 0.01)).toBe(true)
    expect(near(xyz(saved.target), standing.target, 0.01)).toBe(true)

    // Opened from the overview, it brings the camera back, standing in the room.
    await page.getByRole('button', { name: 'Overview' }).click()
    await settled(page, (v) => v.room === null)
    await open.getByRole('button', { name: title }).click()
    await open.getByRole('button', { name: title }).click()
    await settled(page, (v) => v.room === room.id && near(v.position, xyz(saved.eye), 0.5) && near(v.target, xyz(saved.target), 0.5))

    // Replaced from the overview, then cleared.
    await page.getByRole('button', { name: 'Overview' }).click()
    const overview = await settled(page, (v) => v.room === null)
    freshEvents(page)
    await open.getByRole('button', { name: 'Replace view' }).click()
    await waitForListLoading(page, 'notes.list', 'ready')
    const replaced = (await storedNote(page, note.id))!.view!
    expect(replaced.standing).toBe(false)
    expect(near(xyz(replaced.eye), overview.position, 0.01)).toBe(true)
    await open.getByRole('button', { name: 'Clear view' }).click()
    await expect(open.getByTestId('notes.note.view')).toContainText('Opens at its spot')
    expect((await storedNote(page, note.id))!.view).toBeNull()
  })

  test('edits a note, moves it to another layer, places it again and deletes it', async ({ page }) => {
    const first = await makeLayer(page, '#f2994a')
    const second = await makeLayer(page, '#00a3a3')
    await openHome(page)
    await enterRoom(page, room.id)
    const title = makeUnique('Kozijn')
    const { note } = await placeNote(page, first, title, { text: 'Verf bladdert' })

    const open = card(page, title)
    await open.getByRole('button', { name: 'Edit' }).click()
    const form = open.getByTestId('notes.note.edit')
    const retitled = makeUnique('Kozijn rot')
    await form.getByLabel('Layer').selectOption(String(second.id))
    await form.getByLabel('Title').fill(retitled)
    await form.getByLabel('Text').fill('Hout zacht onderin')
    await form.getByRole('button', { name: 'Save' }).click()
    const moved = card(page, retitled)
    await expect(moved.getByTestId('notes.note.layer')).toHaveText(second.name)
    await expect(moved.getByTestId('notes.note.text')).toHaveText('Hout zacht onderin')
    await onHouse(page, (n) => n.tags[note.id] === second.colour)
    expect(await storedNote(page, note.id)).toMatchObject({ layer_id: second.id, title: retitled, text: 'Hout zacht onderin', anchor: note.anchor })

    // Placed again from another room: its anchor alone changes.
    await enterRoom(page, otherRoom.id)
    await moved.getByRole('button', { name: 'Place again' }).click()
    const placed = await tapHouse(page, false)
    expect(placed.anchor).not.toBeNull()
    expect(placed.anchor).not.toEqual(note.anchor)
    await waitForListLoading(page, 'notes.list', 'ready')
    expect(await storedNote(page, note.id)).toMatchObject({ layer_id: second.id, title: retitled, text: 'Hout zacht onderin', view: null, anchor: placed.anchor })

    await moved.getByRole('button', { name: 'Delete' }).click()
    const confirm = page.getByTestId('notes.note.delete-confirm')
    await expect(confirm).toContainText(`Delete the note “${retitled}”?`)
    await confirm.getByRole('button', { name: 'Delete' }).click()
    await expect(card(page, retitled)).toHaveCount(0)
    await onHouse(page, (n) => !(String(note.id) in n.tags))
    expect(await storedNote(page, note.id)).toBeUndefined()
  })

  test('shows the alert for a note whose anchor went away, from which it is placed again or deleted', async ({ page }) => {
    const layer = await makeLayer(page, '#e056a0')
    const gone = makeUnique('weg')
    expect(elementIds.has(gone)).toBe(false)
    const view = { eye: { x: 0, y: 0, z: 900 }, target: { x: 600, y: 600, z: 0 }, standing: false }
    const make = async (title: string) => {
      const response = await page.request.post('/api/notes', {
        data: { layer_id: layer.id, title, text: 'Bij de oude deur', anchor: { element: gone, side: 'left', x: 40, y: 120 }, view },
      })
      expect(response.status()).toBe(201)
      return (await response.json()) as Note
    }
    const kept = await make(makeUnique('Oude deur'))
    const dropped = await make(makeUnique('Oude gang'))
    await openHome(page)

    await onHouse(page, (n) => n.lost.includes(String(kept.id)) && n.lost.includes(String(dropped.id)))
    for (const note of [kept, dropped]) {
      const alert = card(page, note.title).getByTestId('notes.note.lost')
      await expect(alert).toContainText('Its anchor went away')
      await expect(alert.getByRole('button', { name: 'Place again' })).toBeVisible()
      await expect(alert.getByRole('button', { name: 'Delete' })).toBeVisible()
    }

    // Placed again, it keeps its layer, title, text and saved view.
    await enterRoom(page, room.id)
    await card(page, kept.title).getByTestId('notes.note.lost').getByRole('button', { name: 'Place again' }).click()
    const placed = await tapHouse(page, false)
    expect(placed.anchor).not.toBeNull()
    await onHouse(page, (n) => n.tags[kept.id] === layer.colour && !n.lost.includes(String(kept.id)))
    await expect(card(page, kept.title).getByTestId('notes.note.lost')).toHaveCount(0)
    expect(await storedNote(page, kept.id)).toMatchObject({ layer_id: layer.id, title: kept.title, text: kept.text, view, anchor: placed.anchor })

    // Deleted from the alert.
    await card(page, dropped.title).getByTestId('notes.note.lost').getByRole('button', { name: 'Delete' }).click()
    await page.getByTestId('notes.note.delete-confirm').getByRole('button', { name: 'Delete' }).click()
    await expect(card(page, dropped.title)).toHaveCount(0)
    expect(await storedNote(page, dropped.id)).toBeUndefined()
  })
})

test.describe('Notes drawer on a phone', () => {
  const phone = devices['Pixel 7']
  test.use({ viewport: phone.viewport, userAgent: phone.userAgent, deviceScaleFactor: phone.deviceScaleFactor, isMobile: true, hasTouch: true })

  test.beforeEach(async ({ page, auth }) => {
    await auth.createSession({ name: 'The Owner', roles: ['admin'] })
    await clearLayers(page)
  })

  test('places a note by a tap, and opens the drawer at a note whose tag is tapped', async ({ page }) => {
    const layer = await makeLayer(page, '#2f80ed')
    await openHome(page)

    // The panel is a drawer at the bottom of the page, under the house, closed.
    const area = (await page.getByTestId('home.page').boundingBox())!
    const closed = (await panel(page).boundingBox())!
    await expect(panel(page)).toHaveAttribute('data-drawer', 'closed')
    expect(closed).toEqual({ x: area.x, y: area.y + area.height - closed.height, width: area.width, height: closed.height })
    expect(await canvas(page).boundingBox()).toEqual({ x: area.x, y: area.y, width: area.width, height: area.height - closed.height })
    await expect(panel(page).getByTestId('notes.layers')).toBeHidden()

    await enterRoom(page, room.id, true)
    const title = makeUnique('Tegel los')
    const { note, point } = await placeNote(page, layer, title, { touch: true })
    await expect(panel(page)).toHaveAttribute('data-drawer', 'open')
    await onHouse(page, (n) => n.tags[note.id] === layer.colour)

    // The note closed and the drawer with it, its tag tapped: the drawer opens at the note.
    await card(page, title).getByRole('button', { name: title }).tap()
    await expect(card(page, title)).toHaveAttribute('data-open', 'false')
    await panel(page).getByRole('button', { name: 'Hide the notes' }).tap()
    await expect(panel(page)).toHaveAttribute('data-drawer', 'closed')
    await expect(card(page, title)).toBeHidden()
    freshEvents(page)
    await page.touchscreen.tap(...(await centre(canvas(page))))
    await expect(panel(page)).toHaveAttribute('data-drawer', 'open')
    await expect(card(page, title)).toHaveAttribute('data-open', 'true')
    await expect(card(page, title)).toBeInViewport()
    await onHouse(page, (n) => n.open === String(note.id))
    const open = (await panel(page).boundingBox())!
    expect(open.y + open.height).toBe(area.y + area.height)
    expect(await canvas(page).boundingBox()).toEqual({ x: area.x, y: area.y, width: area.width, height: area.height - open.height })

    // Opened from the drawer, from the overview, the house flies to it.
    await page.getByRole('button', { name: 'Menu' }).tap()
    await page.getByRole('button', { name: 'Overview' }).tap()
    await settled(page, (v) => v.room === null)
    await card(page, title).getByRole('button', { name: title }).tap()
    await expect(card(page, title)).toHaveAttribute('data-open', 'false')
    await card(page, title).getByRole('button', { name: title }).tap()
    await settled(page, (v) => v.room === null && near(v.target, point, 1))
  })
})

function xyz(p: { x: number; y: number; z: number }): Vec3 {
  return [p.x, p.y, p.z]
}

function near(a: Vec3, b: Vec3, tolerance: number): boolean {
  return a.every((c, i) => Math.abs(c - b[i]) <= tolerance)
}
