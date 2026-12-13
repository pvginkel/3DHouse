/**
 * The home page is the house viewer on model/house.yaml, with its toolbar and
 * plan inset. What the spec expects is read from the house file as written and
 * its subjects are picked by rule, so a correction to the model breaks nothing.
 * The viewer gets real pointer and key input where it sits on the site, under
 * the header and beside the notes panel, and the spec reads the result from the
 * page and from the `house.view` test events.
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Locator, Page } from '@playwright/test'
import YAML from 'yaml'
import type { UiStateTestEvent } from '@/lib/test/test-events'
import { test, expect } from '../support/fixtures'
import { waitForUiState, waitTestEvent } from '../support/helpers'

interface HouseFile {
  levels: { id: string; name: string; underlay?: { image: string } }[]
  rooms: {
    id: string
    name?: string
    level: string
    outdoor?: boolean
    outline: [number, number][]
    floor?: number
    ceiling: number
  }[]
  elevationUnderlays?: { image: string }[]
}

const housePath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../model/house.yaml')
const house = YAML.parse(readFileSync(housePath, 'utf8')) as HouseFile
const levelName = (id: string) => house.levels.find((l) => l.id === id)!.name
/** The room to step into: the living room, else the first indoor room. */
const room =
  house.rooms.find((r) => !r.outdoor && /woon|wonen|living/i.test(r.id)) ??
  house.rooms.find((r) => !r.outdoor)!
const roomName = room.name ?? room.id
/** Another room on its level to measure to: the largest indoor one. */
const otherRoom = house.rooms
  .filter((r) => r.level === room.level && !r.outdoor && r !== room)
  .sort((a, b) => bboxArea(b) - bboxArea(a))[0]
/** A level cut away: the one above the ground floor, else the only one. */
const cutLevel = house.levels[1] ?? house.levels[0]
/** The drawings the house file lays under the house, by file name without extension. */
const drawings = [
  ...house.levels.flatMap((l) => (l.underlay ? [l.underlay.image] : [])),
  ...(house.elevationUnderlays ?? []).map((u) => u.image),
].map((image) => image.split('/').pop()!.replace(/\.[^.]+$/, ''))

function bboxArea(r: HouseFile['rooms'][number]): number {
  const [w, d] = bboxSize(r)
  return w * d
}

function bboxSize(r: HouseFile['rooms'][number]): [number, number] {
  const xs = r.outline.map((p) => p[0])
  const ys = r.outline.map((p) => p[1])
  return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]
}

/** What the viewer shows once it has settled after the view moved. */
interface View {
  room: string | null
  level: string | null
  ruler: boolean
  position: [number, number, number]
  target: [number, number, number]
}

/** The first settled view not yet waited for that `match` holds of. */
async function settled(page: Page, match: (view: View) => boolean): Promise<View> {
  const event = await waitTestEvent<UiStateTestEvent>(
    page,
    'ui_state',
    (e) => e.scope === 'house.view' && e.phase === 'ready' && match(e.metadata as unknown as View),
    15_000,
  )
  return event.metadata as unknown as View
}

/** The label the viewer puts on a room's floor, at its anchor, when its level is cut away. */
function roomLabel(page: Page, name: string): Locator {
  const exactly = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)
  return page.getByTestId('house.viewer').locator('.hv-room').filter({ hasText: exactly })
}

/** The page coordinates of an element's centre. */
async function centre(locator: Locator): Promise<[number, number]> {
  const box = await locator.boundingBox()
  expect(box, 'the element is shown').not.toBeNull()
  return [box!.x + box!.width / 2, box!.y + box!.height / 2]
}

/** Cuts the room's level away and waits until the viewer has settled on it. */
async function cutToRoomLevel(page: Page): Promise<void> {
  await page.getByRole('combobox', { name: 'Level' }).selectOption(room.level)
  await settled(page, (v) => v.level === room.level && v.room === null)
}

/** Records the status each drawing is served with as the viewer loads it. */
function trackDrawings(page: Page): Map<string, number> {
  const served = new Map<string, number>()
  page.on('response', (r) => {
    const drawing = drawings.find((d) => r.url().includes(`/${d}`))
    if (drawing) served.set(drawing, r.status())
  })
  return served
}

test.describe('Home page', () => {
  let served: Map<string, number>

  test.beforeEach(async ({ page, auth }) => {
    served = trackDrawings(page)
    await auth.createSession({ name: 'The Owner', roles: ['admin'] })
    await page.goto('/')
  })

  test('shows the house from model/house.yaml with its toolbar and plan inset', async ({ page }) => {
    await expect(page).toHaveTitle('Huis 46 · 3D')
    const ready = await waitForUiState(page, 'house.viewer', 'ready', 60_000)
    expect(ready.metadata).toEqual({ levels: house.levels.length, rooms: expect.any(Number), warnings: 0 })

    // The house fills the page but for the notes panel to its right.
    const canvas = page.getByTestId('house.viewer').locator('canvas')
    await expect(canvas).toBeVisible()
    const area = (await page.getByTestId('home.page').boundingBox())!
    const panel = (await page.getByTestId('notes.panel').boundingBox())!
    expect(panel).toEqual({ x: area.x + area.width - panel.width, y: area.y, width: panel.width, height: area.height })
    expect(await canvas.boundingBox()).toEqual({ x: area.x, y: area.y, width: area.width - panel.width, height: area.height })

    await expect(page.getByRole('button', { name: 'Overview' })).toBeVisible()
    const levels = page.getByRole('combobox', { name: 'Level' })
    await expect(levels.locator('option')).toHaveText(['All levels', ...house.levels.map((l) => l.name)])
    const roomOption = page.getByRole('combobox', { name: 'Go to a room' }).locator(`option[value="${room.id}"]`)
    await expect(roomOption).toHaveText(room.name ?? room.id)
    await expect(page.getByRole('slider', { name: 'Ghost strength' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ruler' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Drawings' })).toBeEnabled()

    const inset = page.getByTestId('house.viewer.ui').locator('.inset')
    await expect(inset.locator('canvas')).toBeVisible()
    await expect(inset.locator('.inset-title')).toHaveText(new RegExp(`^(${house.levels.map((l) => l.name).join('|')})$`))
  })

  test('steps into a room, cuts a level away and goes back to the overview', async ({ page }) => {
    await waitForUiState(page, 'house.viewer', 'ready', 60_000)
    const rooms = page.getByRole('combobox', { name: 'Go to a room' })
    const levels = page.getByRole('combobox', { name: 'Level' })
    const hint = page.getByTestId('house.viewer.ui').locator('.hint')
    const insetTitle = page.getByTestId('house.viewer.ui').locator('.inset-title')

    await rooms.selectOption(room.id)
    await expect(rooms).toHaveValue(room.id)
    await expect(hint).toContainText('use WASD to walk')
    await expect(insetTitle).toHaveText(levelName(room.level))

    await page.getByRole('button', { name: 'Overview' }).click()
    await expect(rooms).toHaveValue('')
    await expect(hint).toContainText('scroll to zoom')

    await levels.selectOption(cutLevel.id)
    await expect(levels).toHaveValue(cutLevel.id)
    await expect(insetTitle).toHaveText(cutLevel.name)
  })

  test('shows the dimensions of the room under the pointer', async ({ page }) => {
    await waitForUiState(page, 'house.viewer', 'ready', 60_000)
    await cutToRoomLevel(page)
    const viewer = page.getByTestId('house.viewer')
    const title = viewer.locator('.hv-title')

    // The pointer on the room's floor, at its label: its size and ceiling as written.
    await page.mouse.move(...(await centre(roomLabel(page, roomName))))
    const [width, depth] = bboxSize(room).map(Math.round)
    const ceiling = room.ceiling - (room.floor ?? 0)
    await expect(title).toHaveText(`${roomName} · ${width} × ${depth} cm · ceiling ≈ ${ceiling} cm`)
    await expect(viewer.locator('.hv-dim')).toHaveText([`≈ ${width} cm`, `≈ ${depth} cm`, `ceiling ≈ ${ceiling} cm`])

    // Off the house, beside it, they go.
    const area = (await page.getByTestId('home.page').boundingBox())!
    await page.mouse.move(area.x + 4, area.y + area.height / 2)
    await expect(title).toHaveCount(0)
    await expect(viewer.locator('.hv-dim')).toHaveCount(0)
  })

  test('measures between two points with the ruler and lays the drawings under the house', async ({ page }) => {
    await waitForUiState(page, 'house.viewer', 'ready', 60_000)
    await cutToRoomLevel(page)
    const viewer = page.getByTestId('house.viewer')
    const ruler = page.getByRole('button', { name: 'Ruler' })
    const hint = page.getByTestId('house.viewer.ui').locator('.hint')

    await ruler.click()
    await expect(ruler).toHaveAttribute('aria-pressed', 'true')
    await expect(hint).toHaveText('Click two points to measure · Esc to stop')
    await settled(page, (v) => v.ruler)

    // A click on each of two rooms' floors puts a point where it was clicked, or
    // on a corner or edge the ruler snaps it to, at most 14 px away; the length shows.
    // The ruler redraws its points as new elements, so one may be gone for a moment.
    const points = viewer.locator('.hv-pt')
    const spots = [await centre(roomLabel(page, roomName)), await centre(roomLabel(page, otherRoom.name ?? otherRoom.id))]
    for (const [i, [x, y]] of spots.entries()) {
      await page.mouse.click(x, y)
      await expect(points).toHaveCount(i + 1)
      await expect.poll(async () => {
        const box = await points.nth(i).boundingBox()
        return box ? Math.hypot(box.x + box.width / 2 - x, box.y + box.height / 2 - y) : Infinity
      }).toBeLessThanOrEqual(14)
    }
    await expect(viewer.locator('.hv-measure')).toHaveText(/^≈ [1-9]\d* cm/)

    await page.keyboard.press('Escape')
    await expect(ruler).toHaveAttribute('aria-pressed', 'false')
    await expect(points).toHaveCount(0)
    await expect(viewer.locator('.hv-measure')).toHaveCount(0)

    // The viewer is ready once every drawing has loaded.
    expect(drawings.length, 'model/house.yaml lays drawings under the house').toBeGreaterThan(0)
    expect(Object.fromEntries(served)).toEqual(Object.fromEntries(drawings.map((d) => [d, 200])))
    const button = page.getByRole('button', { name: 'Drawings' })
    await button.click()
    await page.getByLabel('Floor plans').check()
    await expect(button).toHaveClass(/\bon\b/)
  })

  test('steps into a room by double-click and walks it with the keys', async ({ page }) => {
    await waitForUiState(page, 'house.viewer', 'ready', 60_000)
    await cutToRoomLevel(page)
    const hint = page.getByTestId('house.viewer.ui').locator('.hint')

    await page.mouse.dblclick(...(await centre(roomLabel(page, roomName))))
    const entered = await settled(page, (v) => v.room === room.id)
    await expect(page.getByRole('combobox', { name: 'Go to a room' })).toHaveValue(room.id)
    await expect(page.getByTestId('house.viewer').locator('.hv-caption')).toHaveText(roomName)
    await expect(hint).toContainText('use WASD to walk')

    // Holding W walks the camera straight ahead.
    await page.keyboard.press('w', { delay: 400 })
    const walked = await settled(page, (v) => v.room !== null && v.position.some((c, i) => Math.abs(c - entered.position[i]) > 1))
    const ahead = [entered.target[0] - entered.position[0], entered.target[1] - entered.position[1]]
    const length = Math.hypot(ahead[0], ahead[1])
    const [fx, fy] = [ahead[0] / length, ahead[1] / length]
    const [mx, my] = [walked.position[0] - entered.position[0], walked.position[1] - entered.position[1]]
    expect(mx * fx + my * fy, 'walked forward, in cm').toBeGreaterThan(10)
    expect(Math.abs(mx * fy - my * fx), 'walked sideways, in cm').toBeLessThan(1)
  })
})

test.describe('Production build @preview', () => {
  test.skip(process.env.PLAYWRIGHT_PREVIEW_MODE !== 'true', 'Needs the production build (PLAYWRIGHT_PREVIEW_MODE=true)')

  test('carries the house and its drawings, and no viewer dev page', async ({ page, auth }) => {
    const served = trackDrawings(page)
    await auth.createSession({ name: 'The Owner', roles: ['admin'] })
    await page.goto('/')
    const ready = await waitForUiState(page, 'house.viewer', 'ready', 60_000)
    expect(ready.metadata).toMatchObject({ levels: house.levels.length, warnings: 0 })
    expect(Object.fromEntries(served)).toEqual(Object.fromEntries(drawings.map((d) => [d, 200])))

    // The dev page (viewer/index.html) shows the house with no login; the
    // build answers its address with the site's own page.
    const devPage = await page.request.get('/viewer/')
    const html = await devPage.text()
    expect(html).toContain('<div id="root">')
    expect(html).not.toContain('<div id="viewer">')
  })
})
