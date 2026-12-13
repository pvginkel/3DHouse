/**
 * The site is the owner's: the backend knows one role, the owner's client role
 * admin, and a signed-in user without it meets the No Access screen.
 */

import { test, expect } from '../support/fixtures'
import { waitForUiState } from '../support/helpers'

test.describe('Owner role', () => {
  test('a signed-in user without the owner\'s role gets No Access', async ({ page, auth }) => {
    await auth.createSession({ name: 'Not The Owner', roles: ['editor'] })

    await page.goto('/')

    await waitForUiState(page, 'auth', 'forbidden')
    await expect(page.getByTestId('auth.gate.forbidden')).toBeVisible()
  })
})
