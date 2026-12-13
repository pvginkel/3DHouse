/**
 * The home page is the house viewer on model/house.yaml, with its toolbar and
 * plan inset. What the spec expects is read from the house file as written and
 * its subjects are picked by rule, so a correction to the model breaks nothing.
 */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import YAML from 'yaml'
import { test, expect } from '../support/fixtures'
import { waitForUiState } from '../support/helpers'

interface HouseFile {
  levels: { id: string; name: string; underlay?: { image: string } }[]
  rooms: { id: string; name?: string; level: string; outdoor?: boolean }[]
  elevationUnderlays?: { image: string }[]
}

const housePath = resolve(dirname(fileURLToPath(import.meta.url)), '../../../model/house.yaml')
const house = YAML.parse(readFileSync(housePath, 'utf8')) as HouseFile
const levelName = (id: string) => house.levels.find((l) => l.id === id)!.name
/** The room to step into: the living room, else the first indoor room. */
const room =
  house.rooms.find((r) => !r.outdoor && /woon|wonen|living/i.test(r.id)) ??
  house.rooms.find((r) => !r.outdoor)!
/** A level cut away: the one above the ground floor, else the only one. */
const cutLevel = house.levels[1] ?? house.levels[0]
/** The drawings the house file lays under the house, by file name without extension. */
const drawings = [
  ...house.levels.flatMap((l) => (l.underlay ? [l.underlay.image] : [])),
  ...(house.elevationUnderlays ?? []).map((u) => u.image),
].map((image) => image.split('/').pop()!.replace(/\.[^.]+$/, ''))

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
    const ready = await waitForUiState(page, 'house.viewer', 'ready', 60_000)
    expect(ready.metadata).toEqual({ levels: house.levels.length, rooms: expect.any(Number), warnings: 0 })

    const canvas = page.getByTestId('house.viewer').locator('canvas')
    await expect(canvas).toBeVisible()
    const area = await page.getByTestId('home.page').boundingBox()
    expect(await canvas.boundingBox()).toEqual(area)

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

  test('measures with the ruler and lays the drawings under the house', async ({ page }) => {
    await waitForUiState(page, 'house.viewer', 'ready', 60_000)
    const ruler = page.getByRole('button', { name: 'Ruler' })
    const hint = page.getByTestId('house.viewer.ui').locator('.hint')

    await ruler.click()
    await expect(ruler).toHaveAttribute('aria-pressed', 'true')
    await expect(hint).toHaveText('Click two points to measure · Esc to stop')
    await page.keyboard.press('Escape')
    await expect(ruler).toHaveAttribute('aria-pressed', 'false')

    // The viewer is ready once every drawing has loaded.
    expect(drawings.length, 'model/house.yaml lays drawings under the house').toBeGreaterThan(0)
    expect(Object.fromEntries(served)).toEqual(Object.fromEntries(drawings.map((d) => [d, 200])))
    const button = page.getByRole('button', { name: 'Drawings' })
    await button.click()
    await page.getByLabel('Floor plans').check()
    await expect(button).toHaveClass(/\bon\b/)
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
