import { expect, test, type Page } from '@playwright/test'

// A read that fails must end in an error with « Réessayer », never in an endless skeleton or a false « you have nobody yet ».
// API stubbed; every path in `down` answers 500 until it is taken out.
const soon = Math.floor(Date.now() / 1000) + 3 * 86_400
const NO_FAMILIES = 'Pas encore de famille dans ton carnet : ajoute la première ici.'
const encounter = { id: 'e1', child_id: 'c1', kind: 'park', title: 'Glissades', starts_at: soon, ends_at: null, place: null, status: 'proposed', cover: null, series_id: null }
const openWindow = { id: 'w1', starts_at: soon + 86_400, ends_at: soon + 90_000, note: 'Parc ou chez nous', targets: [] }

async function stub(page: Page, down: Set<string>, over: Record<string, unknown> = {}): Promise<string[]> {
  const reads: string[] = []
  const answers: Record<string, unknown> = {
    health: { ok: true, mail: false, photos: false, invite: false },
    'auth/me': { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'Les Jeanson', tz: 'America/Toronto' }, mail: false, demo: false },
    children: { children: [{ id: 'c1', first_name: 'Noé', birthdate: null, colour: '#c33', position: 0 }] },
    families: { families: [{ id: 'f1', parent_name: 'Julie', email: null, phone: null, child_first_name: 'Léa', child_birthdate: null, allergies: null, notes: null, linked_household_id: null }] },
    groups: { groups: [] },
    places: { places: [] },
    encounters: { encounters: [encounter], invitations: [] },
    calendar: { items: [{ at: openWindow.starts_at, type: 'window', id: 'w1', endsAt: openWindow.ends_at, note: openWindow.note }], birthdays: [] },
    'home-card': { card: null },
    windows: { windows: [openWindow] },
    ...over,
  }
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api/', '')
    reads.push(path)
    return down.has(path) ? r.fulfill({ status: 500, json: { error: 'boom' } }) : r.fulfill({ json: answers[path] ?? {} })
  })
  return reads
}

const alert = (page: Page) => page.getByRole('alert')
const retry = (page: Page) => alert(page).getByRole('button', { name: 'Réessayer' })

for (const width of [390, 1280]) {
  for (const read of ['families', 'windows', 'calendar']) {
    test(`/rencontres with ${read} failing keeps what loaded and retries that read only (${width} px)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      const down = new Set([read])
      const reads = await stub(page, down)
      await page.goto('/rencontres')
      await expect(retry(page)).toBeVisible()
      await expect(alert(page)).toHaveCount(1)
      await expect(page.locator('[aria-busy=true]')).toHaveCount(0)
      await expect(page.getByText('Glissades')).toBeVisible()
      down.clear()
      reads.length = 0
      await retry(page).click()
      await expect(page.getByText('Parc ou chez nous')).toBeVisible()
      await expect(page.getByText('Glissades')).toBeVisible()
      await expect(alert(page)).toHaveCount(0)
      await expect(page.locator('[aria-busy=true]')).toHaveCount(0)
      expect(reads).toEqual([read])
    })
  }
}

test('/rencontres never says the page is empty while a read is missing', async ({ page }) => {
  const down = new Set(['encounters', 'families'])
  await stub(page, down, { encounters: { encounters: [], invitations: [] }, calendar: { items: [], birthdays: [] }, families: { families: [] } })
  await page.goto('/rencontres')
  await expect(retry(page)).toBeVisible()
  await expect(alert(page)).toHaveCount(1)
  await expect(page.getByText('Pour commencer')).toHaveCount(0)
  down.clear()
  await retry(page).click()
  await expect(page.getByText('Pour commencer')).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
})

test('a refresh that fails over older data keeps the data and says nothing', async ({ page }) => {
  await page.clock.install()
  const down = new Set<string>()
  const reads = await stub(page, down)
  await page.goto('/rencontres')
  await expect(page.getByText('Parc ou chez nous')).toBeVisible()
  for (const p of ['encounters', 'calendar', 'windows', 'children', 'families']) down.add(p)
  reads.length = 0
  const asked = () => reads.filter((p) => p === 'families').length
  await page.clock.fastForward(20_000) // past staleTime, then the page comes back to the front
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(asked).toBe(1)
  // The one automatic retry, a second later: only then has the read failed for good.
  await expect.poll(async () => { await page.clock.runFor(500); return asked() }).toBe(2)
  await page.clock.runFor(1_000)
  await expect(page.getByText('Glissades')).toBeVisible()
  await expect(page.getByText('Parc ou chez nous')).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
})

test('/rencontres/nouvelle with families failing: an error, no false « no families », and the typed text survives the retry', async ({ page }) => {
  const down = new Set(['families', 'places', 'groups', 'shared-circles', 'home-card', 'last-guests'])
  const calls = await stub(page, down)
  await page.goto('/rencontres/nouvelle')
  await expect(retry(page)).toBeVisible()
  await expect(alert(page)).toHaveCount(1)
  await expect(page.getByText(NO_FAMILIES)).toHaveCount(0)
  await page.locator('input[name=place]').fill('Parc Molson')
  down.delete('families')
  await retry(page).click()
  await expect(page.getByRole('checkbox', { name: /Léa/ })).toBeVisible()
  await expect(alert(page)).toHaveCount(0) // the optional reads are still failing, and say nothing
  await expect(page.locator('input[name=place]')).toHaveValue('Parc Molson')
  await expect(page.locator('.sticky-actions button')).toBeEnabled()
  expect(calls).not.toContain('encounters') // the retry sits inside the form: it must not send it
})

test('/rencontres/nouvelle with children failing says why the button is off, and the retry turns it on', async ({ page }) => {
  const down = new Set(['children', 'families'])
  await stub(page, down)
  await page.goto('/rencontres/nouvelle')
  await expect(retry(page)).toBeVisible()
  await expect(alert(page)).toHaveCount(1)
  const create = page.locator('.sticky-actions button')
  await expect(create).toBeDisabled()
  await page.locator('input[name=place]').fill('Parc Molson')
  down.clear()
  await retry(page).click()
  await expect(create).toBeEnabled()
  await expect(page.getByRole('checkbox', { name: /Léa/ })).toBeVisible()
  await expect(page.locator('input[name=place]')).toHaveValue('Parc Molson')
})

test('a sentence from the first steps fills the form despite the failed read, and the retry only ticks the friend', async ({ page }) => {
  const down = new Set(['families'])
  await stub(page, down)
  await page.goto(`/rencontres/nouvelle?say=${encodeURIComponent('au Parc Lafontaine samedi avec Léa')}`)
  await expect(retry(page)).toBeVisible()
  const place = page.locator('input[name=place]')
  await expect(place).toHaveValue('Parc Lafontaine')
  await place.fill('Parc Molson')
  down.clear()
  await retry(page).click()
  await expect(page.getByRole('checkbox', { name: /Léa/ })).toBeChecked()
  await expect(place).toHaveValue('Parc Molson')
})

test('« Je suis libre » with children and families failing: one error, and the note survives the retry', async ({ page }) => {
  const down = new Set(['children', 'families'])
  await stub(page, down)
  await page.goto('/rencontres/nouvelle')
  await page.getByRole('tab', { name: 'Je suis libre, qui veut venir ?' }).click()
  await expect(retry(page)).toBeVisible()
  await expect(alert(page)).toHaveCount(1)
  await expect(page.getByText(NO_FAMILIES)).toHaveCount(0)
  await page.locator('input[name=note]').fill('Au parc')
  down.clear()
  await retry(page).click()
  await page.getByRole('checkbox', { name: /Léa/ }).check()
  await expect(page.locator('input[name=note]')).toHaveValue('Au parc')
  await expect(page.getByRole('button', { name: 'Envoyer la fenêtre' })).toBeEnabled()
})
