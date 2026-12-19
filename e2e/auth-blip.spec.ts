import { expect, test, type Page } from '@playwright/test'

// A failed /api/auth/me is « we do not know », never « signed out »: the server says signed-out with a 200
// `{ signedIn: false }`. A timeout or a 5xx must not throw a parent with a valid 60-day cookie onto the login
// form, on first load or mid-visit. API stubbed.
const ME = { signedIn: true, email: 'marc@example.com', displayName: 'Marc', household: { id: 'h', name: 'Les Jeanson', tz: 'America/Toronto' }, mail: false, demo: false }

// `me` decides each auth/me answer: an object is a 200, a number is that error status.
async function stub(page: Page, me: () => unknown) {
  await page.route('**/api/**', async (r) => {
    const p = new URL(r.request().url()).pathname.replace('/api/', '')
    if (p === 'auth/me') {
      const m = me()
      return typeof m === 'number' ? r.fulfill({ status: m, json: { error: 'boom' } }) : r.fulfill({ json: m })
    }
    if (p === 'health') return r.fulfill({ json: { ok: true, mail: false, photos: false, invite: false } })
    if (p === 'families') return r.fulfill({ json: { families: [] } })
    if (p === 'circle') return r.fulfill({ json: { children: [], book: [] } })
    if (p === 'groups') return r.fulfill({ json: { groups: [] } })
    return r.fulfill({ json: {} })
  })
}

test('a failed session check on first load keeps the address and offers a retry, which opens the page', async ({ page }) => {
  let me: unknown = 500
  await stub(page, () => me)
  await page.goto('/amis')
  await expect(page.getByRole('button', { name: 'Réessayer' })).toBeVisible()
  await expect(page).toHaveURL(/\/amis$/)
  await expect(page.locator('input[type=password]')).toHaveCount(0)
  me = ME
  await page.getByRole('button', { name: 'Réessayer' }).click()
  await expect(page.getByRole('heading', { name: 'Mes amis' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Réessayer' })).toHaveCount(0)
  await expect(page).toHaveURL(/\/amis$/)
})

test('a failed session check mid-visit keeps a signed-in parent on their page', async ({ page }) => {
  let me: unknown = ME
  await stub(page, () => me)
  await page.goto('/compte')
  const name = page.locator('input[name=displayName]')
  await expect(name).toBeVisible()
  me = 503
  const failed = page.waitForResponse((r) => r.url().endsWith('/api/auth/me') && r.status() === 503)
  await name.fill('Marco') // saves itself, then calls refresh()
  await failed
  await expect(page).toHaveURL(/\/compte$/)
  await page.waitForTimeout(300) // give a wrong redirect the time to happen
  await expect(page).toHaveURL(/\/compte$/)
  await expect(name).toBeVisible()
})

test('a 200 signed-out answer still sends the visitor to the home page', async ({ page }) => {
  await stub(page, () => ({ signedIn: false }))
  await page.goto('/amis')
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator('input[type=password]').first()).toBeVisible()
})

test('a failed session check leaves the reply page answerable', async ({ page }) => {
  const soon = Math.floor(Date.now() / 1000) + 3 * 86_400
  await page.route('**/api/health', (r) => r.fulfill({ json: { ok: true, mail: false, photos: false, invite: false } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ status: 500, json: { error: 'boom' } }))
  await page.route('**/api/r/**', (r) => r.fulfill({ json: {
    alive: true,
    encounter: { id: 'e1', child_id: 'c1', kind: 'park', title: 'Au parc', starts_at: soon, ends_at: null, place: 'Parc Lafontaine', address: null, note: null, status: 'proposed', details: {}, hereAt: null },
    host: { child_first_name: 'Noé', parent_name: 'Marc', household_name: 'Les Jeanson', tz: 'America/Toronto' },
    you: { parent_name: 'Julie', email: null, phone: null, child_first_name: 'Léa', allergies: null, reply: null, replyNote: null, remind: false, adults: null, kids: null, scope: 'family' },
    homeCard: null, relais: null, souvenirs: [], souvenirsOpen: false, photos: false, messages: [], series: [],
  } }))
  await page.goto('/r/h7kq-3wpm')
  await expect(page.getByRole('button', { name: 'Oui, on y sera' })).toBeVisible()
  await expect(page).toHaveURL(/\/r\/h7kq-3wpm$/)
})
