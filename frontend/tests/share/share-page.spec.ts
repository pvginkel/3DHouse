/**
 * The share page, /s/<token>: a link opens the house with the viewer's toolbar
 * and plan inset, and a notes panel of the link's layers alone, read-only, for
 * a visitor signed out, one signed in without the owner's role and the owner
 * alike; an unknown, an expired and a deleted link show the page that says the
 * link does not work; on a desktop and on an emulated phone. None of them is
 * sent to the login.
 *
 * The links, layers, notes and photos are made through the owner's API. The
 * worker's backend runs without OIDC: a visitor signed out is the forced 401 on
 * the next GET /api/auth/self, which every page asks, and one without the
 * owner's role a test session. The notes are pinned to the top of the house's
 * first roof, which nothing stands above, picked by rule from model/house.yaml
 * as written. Every photo is invented.
 */

import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { devices, type Locator, type Page } from '@playwright/test'
import YAML from 'yaml'
import type { QueryErrorTestEvent, UiStateTestEvent } from '@/lib/test/test-events'
import type { Layer, Note } from '@/lib/notes'
import { test, expect } from '../support/fixtures'
import type { AuthFactory } from '../support/helpers/auth-factory'
import { makeUnique, waitForListLoading, waitForUiState, waitTestEvent } from '../support/helpers'
import { getTestEventBuffer } from '../support/helpers/test-events'

type Vec3 = [number, number, number]
type Anchor = Note['anchor']

interface HouseFile {
  roofs: { id: string; outline: Vec3[] }[]
}

const housePath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../model/house.yaml')
const house = YAML.parse(readFileSync(housePath, 'utf8')) as HouseFile

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/**
 * A roof's anchor frame as the viewer builds it: x along the eave and y up the
 * slope from its outline's first point, on the plane's upward normal.
 */
function roofFrame(outline: Vec3[]): { origin: Vec3; h: Vec3; s: Vec3 } {
  let n: Vec3 = [0, 0, 0]
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]
    n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])]
  })
  const l = Math.hypot(...n) * Math.sign(n[2])
  n = [n[0] / l, n[1] / l, n[2] / l]
  const hl = Math.hypot(n[0], n[1])
  let h: Vec3 = [-n[1] / hl, n[0] / hl, 0]
  let s: Vec3 = [n[1] * h[2] - n[2] * h[1], n[2] * h[0] - n[0] * h[2], n[0] * h[1] - n[1] * h[0]]
  if (s[2] < 0) {
    s = [-s[0], -s[1], -s[2]]
    h = [-h[0], -h[1], -h[2]]
  }
  return { origin: outline[0], h, s }
}

/** The roof the notes are pinned to: the house's first. */
const roof = house.roofs[0]
const frame = roofFrame(roof.outline)
const corners = roof.outline.map((p) => [dot(sub(p, frame.origin), frame.h), dot(sub(p, frame.origin), frame.s)])
const [xMin, xMax] = [Math.min(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[0]))]
const [yMin, yMax] = [Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[1]))]

/**
 * A spot on the roof's top, at fractions of the way along its eave and up its
 * slope, in whole centimetres: low on the slope, below its roof windows. Its
 * anchor, and its point on the house.
 */
function roofSpot(along: number, up: number): { anchor: Anchor; point: Vec3 } {
  const x = Math.round(xMin + along * (xMax - xMin))
  const y = Math.round(yMin + up * (yMax - yMin))
  const { origin: o, h, s } = frame
  return { anchor: { element: roof.id, side: 'top', x, y }, point: [o[0] + x * h[0] + y * s[0], o[1] + x * h[1] + y * s[1], o[2] + x * h[2] + y * s[2]] }
}

/** An invented image, one grey pixel, as a PNG. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==', 'base64')

/** A day a year or more ahead, so a link made with it works. */
const FUTURE = `${new Date().getFullYear() + 1}-12-31`

/** What the viewer shows once it has settled after the view moved. */
interface View {
  position: Vec3
  target: Vec3
}

/** The notes the page handed the house: the tags drawn by colour, the lost ones and the opened one. */
interface OnHouse {
  tags: Record<string, string>
  lost: string[]
  open: string | null
}

async function uiState<T>(page: Page, scope: string, match: (m: T) => boolean, timeout = 15_000): Promise<T> {
  const event = await waitTestEvent<UiStateTestEvent>(
    page,
    'ui_state',
    (e) => e.scope === scope && e.phase === 'ready' && match(e.metadata as unknown as T),
    timeout,
  )
  return event.metadata as unknown as T
}

const settled = (page: Page, match: (v: View) => boolean) => uiState<View>(page, 'house.view', match)
const onHouse = (page: Page, match: (n: OnHouse) => boolean) => uiState<OnHouse>(page, 'house.notes', match)

/** Forgets the test events so far, so a wait matches only what the next action brings. */
function freshEvents(page: Page): void {
  getTestEventBuffer(page).clear()
}

/** The page coordinates of an element's centre. */
async function centre(locator: Locator): Promise<[number, number]> {
  const box = await locator.boundingBox()
  expect(box, 'the element is shown').not.toBeNull()
  return [box!.x + box!.width / 2, box!.y + box!.height / 2]
}

function near(a: Vec3, b: Vec3, tolerance: number): boolean {
  return a.every((c, i) => Math.abs(c - b[i]) <= tolerance)
}

const canvas = (page: Page) => page.getByTestId('house.viewer').locator('canvas')
const panel = (page: Page) => page.getByTestId('notes.panel')
const card = (page: Page, title: string) => panel(page).getByTestId('notes.note').filter({ hasText: title })

/** Every control on the owner's page that writes, by its name. */
const WRITES = /^(Place a note|New layer|Save measurement|Edit|Delete|Save view|Replace view|Clear view|Place again|Measure again|Add photos)\b/

/** The page has no control that writes, no user menu and no tab bar. */
async function expectReadOnly(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: WRITES })).toHaveCount(0)
  await expect(page.locator('input[type=file]')).toHaveCount(0)
  await expect(page.getByTestId('app-shell.topbar.user')).toHaveCount(0)
  await expect(page.getByRole('tab')).toHaveCount(0)
}

/** Records every request for the login, from here on. */
function recordLoginRequests(page: Page): string[] {
  const urls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/auth/login')) urls.push(request.url())
  })
  return urls
}

/** Records the path of every request the page makes to the API, from here on. */
function recordApiRequests(page: Page): string[] {
  const paths: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/')) paths.push(path)
  })
  return paths
}

/** Signs the browser out: the next auth check answers 401. */
async function signOut(auth: AuthFactory): Promise<void> {
  await auth.clearSession()
  await auth.forceError(401)
}

/** Waits until the auth check has answered 401: the redirect, if any, has been decided by then. */
async function waitForSignedOut(page: Page): Promise<void> {
  await waitTestEvent<QueryErrorTestEvent>(page, 'query_error', (e) => e.status === 401 && e.queryKey.startsWith('getAuthSelf'))
}

async function makeLayer(page: Page, colour: string): Promise<Layer> {
  const response = await page.request.post('/api/layers', { data: { name: makeUnique('Layer'), colour } })
  expect(response.status()).toBe(201)
  return (await response.json()) as Layer
}

async function makeNote(page: Page, layer: Layer, body: { anchor: Anchor; view?: Note['view']; measurement?: Note['measurement'] }): Promise<Note> {
  const title = makeUnique('Note')
  const response = await page.request.post('/api/notes', {
    data: { layer_id: layer.id, title, text: `Tekst bij ${title}`, view: null, measurement: null, ...body },
  })
  expect(response.status()).toBe(201)
  return (await response.json()) as Note
}

async function addPhoto(page: Page, note: Note): Promise<number> {
  const response = await page.request.post(`/api/notes/${note.id}/photos`, {
    multipart: { file: { name: 'invented.png', mimeType: 'image/png', buffer: PIXEL } },
  })
  expect(response.status()).toBe(201)
  return ((await response.json()) as { id: number }).id
}

/** A link to `layers`, through the owner's API: its id and its token. */
async function makeLink(page: Page, layers: Layer[]): Promise<{ id: number; token: string }> {
  const response = await page.request.post('/api/share-links', {
    data: { name: makeUnique('Link'), expiry_date: FUTURE, layer_ids: layers.map((l) => l.id) },
  })
  expect(response.status()).toBe(201)
  const made = (await response.json()) as { share_link: { id: number }; token: string }
  return { id: made.share_link.id, token: made.token }
}

/**
 * Two layers a link covers, and one it does not, each with notes: in the
 * first a note with a photo, a note with a saved view and a saved
 * measurement; in the second a note; in the third a note with a photo.
 */
async function seed(page: Page) {
  const first = await makeLayer(page, '#d64545')
  const second = await makeLayer(page, '#2f80ed')
  const other = await makeLayer(page, '#27ae60')
  const spot = roofSpot(0.1, 0.05)
  const photoNote = await makeNote(page, first, { anchor: spot.anchor })
  const photo = await addPhoto(page, photoNote)
  const viewed = roofSpot(0.3, 0.05)
  const view = { eye: { x: viewed.point[0] + 300, y: viewed.point[1] + 300, z: viewed.point[2] + 300 }, target: { x: viewed.point[0], y: viewed.point[1], z: viewed.point[2] }, standing: false }
  const viewNote = await makeNote(page, first, { anchor: viewed.anchor, view })
  const [near, far] = [roofSpot(0.5, 0.05), roofSpot(0.5, 0.25)]
  const measurement = await makeNote(page, first, { anchor: near.anchor, measurement: { far_end: far.anchor } })
  const secondNote = await makeNote(page, second, { anchor: roofSpot(0.7, 0.05).anchor })
  const otherNote = await makeNote(page, other, { anchor: roofSpot(0.9, 0.05).anchor })
  await addPhoto(page, otherNote)
  const link = await makeLink(page, [first, second])
  return {
    link,
    first,
    second,
    other,
    photoNote: { ...photoNote, point: spot.point, photo },
    viewNote: { ...viewNote, view },
    measurement: { ...measurement, length: far.anchor.y - near.anchor.y, mid: near.point.map((c, i) => (c + far.point[i]) / 2) as Vec3 },
    secondNote,
    otherNote,
  }
}

/** Opens a link's page and waits for its share and the house. */
async function openLink(page: Page, token: string): Promise<void> {
  await page.goto(`/s/${token}`)
  await waitForListLoading(page, 'share', 'ready')
  await waitForUiState(page, 'house.viewer', 'ready', 60_000)
}

const visitors: { who: string; enter: (auth: AuthFactory) => Promise<void>; entered: (page: Page) => Promise<unknown> }[] = [
  { who: 'a visitor signed out', enter: signOut, entered: waitForSignedOut },
  {
    who: "a visitor signed in without the owner's role",
    enter: (auth) => auth.createSession({ name: 'Not The Owner', roles: ['editor'] }),
    entered: (page) => waitForUiState(page, 'auth', 'forbidden'),
  },
  { who: 'the owner', enter: async () => {}, entered: (page) => waitForUiState(page, 'auth', 'ready') },
]

test.describe('Share page', () => {
  test.beforeEach(async ({ auth }) => {
    await auth.createSession({ name: 'The Owner', roles: ['admin'] })
  })

  for (const { who, enter, entered } of visitors) {
    test(`${who} sees the link's layers, notes and photos alone, read through its token, and nothing that writes`, async ({ page, auth }) => {
      const seeded = await seed(page)
      const { token } = seeded.link
      await enter(auth)
      const logins = recordLoginRequests(page)
      const requests = recordApiRequests(page)

      await openLink(page, token)
      await entered(page)
      expect(new URL(page.url()).pathname).toBe(`/s/${token}`)
      expect(logins).toEqual([])

      // The house with its toolbar and plan inset.
      await expect(page.getByRole('button', { name: 'Overview' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Ruler' })).toBeVisible()
      await expect(page.getByTestId('house.viewer.ui').locator('.inset')).toBeVisible()

      // The link's layers and their notes alone, drawn on the house in their colours.
      await expect(panel(page).getByTestId('notes.layer.name')).toHaveText([seeded.first.name, seeded.second.name])
      const shared = [seeded.photoNote, seeded.viewNote, seeded.measurement, seeded.secondNote]
      await expect(panel(page).getByTestId('notes.note.title')).toHaveText(shared.map((n) => n.title))
      const colours = Object.fromEntries(shared.map((note) => [note.id, note.layer_id === seeded.first.id ? seeded.first.colour : seeded.second.colour]))
      await onHouse(page, (n) => JSON.stringify(n.tags) === JSON.stringify(colours) && n.lost.length === 0)
      await expect(card(page, seeded.measurement.title).getByTestId('notes.note.length')).toHaveText(`≈ ${seeded.measurement.length} cm`)

      // The photo comes through the link's token.
      const thumbnail = card(page, seeded.photoNote.title).getByTestId('notes.note.thumbnails').locator('img')
      await expect(thumbnail).toHaveAttribute('src', `/api/share/${token}/photos/${seeded.photoNote.photo}/thumbnail`)
      await expect.poll(() => thumbnail.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0)

      // Nothing writes, a note opened included.
      await expectReadOnly(page)
      await card(page, seeded.photoNote.title).getByRole('button', { name: seeded.photoNote.title }).click()
      const shown = card(page, seeded.photoNote.title).getByTestId('notes.note.photo')
      await expect(shown).toHaveAttribute('src', `/api/share/${token}/photos/${seeded.photoNote.photo}/view`)
      await expect(card(page, seeded.photoNote.title).getByTestId('notes.note.text')).toHaveText(seeded.photoNote.text)
      await expectReadOnly(page)
      await expect(card(page, seeded.photoNote.title).getByRole('button', { name: 'Delete this photo' })).toHaveCount(0)

      // Everything came through the link's token: of the API the page asked only
      // that, and the auth check every page makes; none of the owner's endpoints.
      const throughToken = (path: string) => path === `/api/share/${token}` || path.startsWith(`/api/share/${token}/`)
      expect(requests.filter((path) => path !== '/api/auth/self' && !throughToken(path))).toEqual([])
      expect(requests).toContain(`/api/share/${token}`)
    })
  }

  test('shows and hides a layer, flies to a note, its saved view and a saved measurement, and opens a note from its tag', async ({ page, auth }) => {
    const seeded = await seed(page)
    await signOut(auth)
    await openLink(page, seeded.link.token)
    const photoCard = card(page, seeded.photoNote.title)

    // Hidden, the second layer's tags leave the house and its notes the panel; shown, they come back.
    const row = panel(page).getByTestId('notes.layer').filter({ hasText: seeded.second.name })
    freshEvents(page)
    await row.getByRole('checkbox', { name: `Show ${seeded.second.name}` }).uncheck()
    await onHouse(page, (n) => !(String(seeded.secondNote.id) in n.tags) && String(seeded.photoNote.id) in n.tags)
    await expect(card(page, seeded.secondNote.title)).toHaveCount(0)
    freshEvents(page)
    await row.getByRole('checkbox', { name: `Show ${seeded.second.name}` }).check()
    await onHouse(page, (n) => n.tags[seeded.secondNote.id] === seeded.second.colour)
    await expect(card(page, seeded.secondNote.title)).toBeVisible()

    // Opened in the panel, a note with a saved view flies to it, a saved measurement to both its ends.
    const viewCard = card(page, seeded.viewNote.title)
    freshEvents(page)
    await viewCard.getByRole('button', { name: seeded.viewNote.title }).click()
    const { eye, target } = seeded.viewNote.view
    await settled(page, (v) => near(v.position, [eye.x, eye.y, eye.z], 0.5) && near(v.target, [target.x, target.y, target.z], 0.5))
    await onHouse(page, (n) => n.open === String(seeded.viewNote.id))
    freshEvents(page)
    await card(page, seeded.measurement.title).getByRole('button', { name: seeded.measurement.title }).click()
    await settled(page, (v) => near(v.target, seeded.measurement.mid, 1))

    // A note flown to from the panel and closed again, its tag clicked: it opens.
    freshEvents(page)
    await photoCard.getByRole('button', { name: seeded.photoNote.title }).click()
    await settled(page, (v) => near(v.target, seeded.photoNote.point, 1))
    await photoCard.getByRole('button', { name: seeded.photoNote.title }).click()
    await expect(photoCard).toHaveAttribute('data-open', 'false')
    await onHouse(page, (n) => n.open === null)
    freshEvents(page)
    await page.mouse.click(...(await centre(canvas(page))))
    await expect(photoCard).toHaveAttribute('data-open', 'true')
    await onHouse(page, (n) => n.open === String(seeded.photoNote.id))
    await expect(photoCard.getByTestId('notes.note.photo-position')).toHaveText('1 of 1')
  })

  test.describe('A link that does not work', () => {
    /** A link that works, to a layer with a note: its id and its token. */
    const workingLink = async (page: Page) => {
      const layer = await makeLayer(page, '#9b51e0')
      await makeNote(page, layer, { anchor: roofSpot(0.1, 0.05).anchor })
      const link = await makeLink(page, [layer])
      expect((await page.request.get(`/api/share/${link.token}`)).status()).toBe(200)
      return link
    }

    const cases: { what: string; token: (page: Page) => Promise<string> }[] = [
      { what: 'an unknown link', token: async () => randomBytes(32).toString('base64url') },
      {
        what: 'an expired link',
        token: async (page) => {
          const link = await workingLink(page)
          const response = await page.request.put(`/api/testing/share-links/${link.id}/expiry-date`, { data: { expiry_date: '2000-01-01' } })
          expect(response.status()).toBe(204)
          return link.token
        },
      },
      {
        what: 'a deleted link',
        token: async (page) => {
          const link = await workingLink(page)
          expect((await page.request.delete(`/api/share-links/${link.id}`)).status()).toBe(204)
          return link.token
        },
      },
    ]

    for (const { what, token: spoiled } of cases) {
      test(`${what} shows the page that says the link does not work, without a redirect to the login`, async ({ page, auth }) => {
        const token = await spoiled(page)
        await signOut(auth)
        const logins = recordLoginRequests(page)

        await page.goto(`/s/${token}`)
        await waitForSignedOut(page)
        await waitForListLoading(page, 'share', 'error')
        await expect(page.getByTestId('share.not-found')).toContainText('This link does not work')
        await expect(page.getByTestId('house.viewer')).toHaveCount(0)
        await expect(panel(page)).toHaveCount(0)
        expect(new URL(page.url()).pathname).toBe(`/s/${token}`)
        expect(logins).toEqual([])
      })
    }
  })
})

test.describe('Share page on a phone', () => {
  const phone = devices['Pixel 7']
  test.use({ viewport: phone.viewport, userAgent: phone.userAgent, deviceScaleFactor: phone.deviceScaleFactor, isMobile: true, hasTouch: true })

  test.beforeEach(async ({ auth }) => {
    await auth.createSession({ name: 'The Owner', roles: ['admin'] })
  })

  test("the link's notes are a drawer under the house, opened at a note whose tag is tapped, with nothing that writes", async ({ page, auth }) => {
    const seeded = await seed(page)
    await signOut(auth)
    await openLink(page, seeded.link.token)
    const photoCard = card(page, seeded.photoNote.title)

    // The panel is a drawer at the bottom of the page, under the house, closed.
    const area = (await page.getByTestId('share.page').boundingBox())!
    const closed = (await panel(page).boundingBox())!
    await expect(panel(page)).toHaveAttribute('data-drawer', 'closed')
    expect(closed).toEqual({ x: area.x, y: area.y + area.height - closed.height, width: area.width, height: closed.height })
    expect(await canvas(page).boundingBox()).toEqual({ x: area.x, y: area.y, width: area.width, height: area.height - closed.height })
    await expect(panel(page).getByTestId('notes.layers')).toBeHidden()

    // Opened, it lists the link's layers and notes, and nothing in it writes.
    await panel(page).getByRole('button', { name: 'Show the notes' }).tap()
    await expect(panel(page)).toHaveAttribute('data-drawer', 'open')
    await expect(panel(page).getByTestId('notes.layer.name')).toHaveText([seeded.first.name, seeded.second.name])
    await expect(card(page, seeded.otherNote.title)).toHaveCount(0)
    await expectReadOnly(page)

    // A note opened from the drawer flies the house to it; closed, and the drawer with it, its tag tapped: the drawer opens at the note.
    freshEvents(page)
    await photoCard.getByRole('button', { name: seeded.photoNote.title }).tap()
    await settled(page, (v) => near(v.target, seeded.photoNote.point, 1))
    await expectReadOnly(page)
    await photoCard.getByRole('button', { name: seeded.photoNote.title }).tap()
    await expect(photoCard).toHaveAttribute('data-open', 'false')
    await panel(page).getByRole('button', { name: 'Hide the notes' }).tap()
    await expect(panel(page)).toHaveAttribute('data-drawer', 'closed')
    await expect(photoCard).toBeHidden()
    freshEvents(page)
    await page.touchscreen.tap(...(await centre(canvas(page))))
    await expect(panel(page)).toHaveAttribute('data-drawer', 'open')
    await expect(photoCard).toHaveAttribute('data-open', 'true')
    await expect(photoCard).toBeInViewport()
    await onHouse(page, (n) => n.open === String(seeded.photoNote.id))
    const open = (await panel(page).boundingBox())!
    expect(open.y + open.height).toBe(area.y + area.height)
    expect(await canvas(page).boundingBox()).toEqual({ x: area.x, y: area.y, width: area.width, height: area.height - open.height })
  })
})
