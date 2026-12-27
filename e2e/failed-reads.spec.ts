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

test('/amis with families failing: an error, no false « nobody yet », and the retry brings the list back', async ({ page }) => {
  const down = new Set(['families'])
  const linked = [{ linkId: 'l1', otherHousehold: 'h2', childName: 'Zoé', parentName: 'Anne', lastAt: null, nextAt: null }]
  const reads = await stub(page, down, { circle: { children: [{ child: { id: 'c1' }, linked }] } })
  await page.goto('/amis')
  await expect(retry(page)).toBeVisible()
  await expect(alert(page)).toHaveCount(1)
  await expect(page.getByText('Noé').first()).toBeVisible() // the children did load
  await expect(page.getByText('Aucune famille encore.')).toHaveCount(0)
  await expect(page.getByText('Aussi sur Viens jouer')).toHaveCount(0) // unknown until my own list is read
  down.clear()
  reads.length = 0
  await retry(page).click()
  await expect(page.locator('details.friend', { hasText: 'Léa' })).toBeVisible()
  await expect(page.getByText('Aussi sur Viens jouer')).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
  // Only what failed is asked again (the rows that then appear make reads of their own).
  expect(reads.filter((p) => ['families', 'children', 'groups', 'circle'].includes(p))).toEqual(['families'])
})

const homeForm = (page: Page) => page.locator('form', { has: page.locator('input[name=nutFree]') })

test('« Chez nous » unread shows no form to save over the stored card, and the retry shows the saved values', async ({ page }) => {
  const down = new Set(['home-card'])
  await stub(page, down, { 'home-card': { card: { dog: true, pool: false, screens: 'little', nutFree: true, note: 'Le chien est doux' } } })
  await page.goto('/compte?tab=home')
  await expect(retry(page)).toBeVisible()
  await expect(homeForm(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Enregistrer' })).toHaveCount(0)
  down.clear()
  await retry(page).click()
  await expect(page.locator('input[name=dog]')).toBeChecked()
  await expect(page.locator('input[name=nutFree]')).toBeChecked()
  await expect(page.locator('input[name=pool]')).not.toBeChecked()
  await expect(page.locator('select[name=screens]')).toHaveValue('little')
  await expect(page.locator('textarea[name=note]')).toHaveValue('Le chien est doux')
  await expect(alert(page)).toHaveCount(0)
})

test('« Chez nous » never filled in (card: null) shows the blank form', async ({ page }) => {
  await stub(page, new Set())
  await page.goto('/compte?tab=home')
  await expect(homeForm(page).getByRole('button', { name: 'Enregistrer' })).toBeEnabled()
  await expect(page.locator('input[name=dog]')).not.toBeChecked()
  await expect(page.locator('textarea[name=note]')).toHaveValue('')
  await expect(alert(page)).toHaveCount(0)
})

const DEAD_LINK = 'Ce lien ne fonctionne plus, demande-en un nouveau.'

test('/rejoindre with the read failing never calls the invitation dead, and the retry opens the form', async ({ page }) => {
  const down = new Set(['join'])
  await stub(page, down, { join: { household: 'Les Jeanson', inviter: 'Marc' } })
  await page.goto('/rejoindre?t=abc123')
  await expect(retry(page)).toBeVisible()
  await expect(page.getByText(DEAD_LINK)).toHaveCount(0)
  down.clear()
  await retry(page).click()
  await expect(page.getByRole('heading', { name: 'Rejoindre Les Jeanson' })).toBeVisible()
  await expect(page.locator('input[name=password]')).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
})

test('/rejoindre answered 404 says the link is dead, with no retry', async ({ page }) => {
  await stub(page, new Set())
  await page.route('**/api/join?*', (r) => r.fulfill({ status: 404, json: { error: 'x' } }))
  await page.goto('/rejoindre?t=spent')
  await expect(page.getByText(DEAD_LINK)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Réessayer' })).toHaveCount(0)
})

// ---- the bell and the account cards ----------------------------------------------------------------------------------
const NOTHING_NEW = 'Rien de nouveau pour l’instant.'
const note = { id: 'n1', kind: 'invite', title: 'Julie t’invite au parc', body: null, url: '/rencontres/e1', created_at: Math.floor(Date.now() / 1000) - 600, read_at: null }
const bell = (page: Page) => page.getByRole('button', { name: /^Notifications/ })
const panel = (page: Page) => page.locator('#bell-panel')
// The panel is inside the screen and nothing in it is cut off or scrolls sideways.
async function fits(page: Page) {
  const box = (await panel(page).boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  expect(await panel(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
}

test('the bell with its read failing: silent while closed, an error and not « nothing new » once open, and the retry brings the list (320 px)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const down = new Set(['notifications'])
  const reads = await stub(page, down, { notifications: { notifications: [note] } })
  await page.goto('/rencontres')
  await expect.poll(() => reads.filter((p) => p === 'notifications').length).toBe(2) // the read and its one automatic retry
  await expect(page.getByText('Glissades')).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
  await bell(page).click()
  await expect(panel(page).getByRole('button', { name: 'Réessayer' })).toBeVisible()
  await expect(alert(page)).toHaveCount(1)
  await expect(page.getByText(NOTHING_NEW)).toHaveCount(0)
  await fits(page)
  down.clear()
  await retry(page).click()
  await expect(panel(page).getByText('Julie t’invite au parc')).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
})

test('the bell still loading says so, and « nothing new » only once the server answered an empty list', async ({ page }) => {
  await stub(page, new Set())
  let answer = () => {}
  const held = new Promise<void>((ok) => { answer = ok })
  await page.route('**/api/notifications?*', async (r) => { await held; return r.fulfill({ json: { notifications: [] } }) })
  await page.goto('/rencontres')
  await bell(page).click()
  await expect(panel(page).getByText('Chargement…')).toBeVisible()
  await expect(page.getByText(NOTHING_NEW)).toHaveCount(0)
  answer()
  await expect(panel(page).getByText(NOTHING_NEW)).toBeVisible()
  await expect(panel(page).getByText('Chargement…')).toHaveCount(0)
  await expect(alert(page)).toHaveCount(0)
})

test('a bell refresh that fails over an older list keeps the list and says nothing', async ({ page }) => {
  await page.clock.install()
  const down = new Set<string>()
  const reads = await stub(page, down, { notifications: { notifications: [note] } })
  await page.goto('/rencontres')
  await bell(page).click()
  await expect(panel(page).getByText('Julie t’invite au parc')).toBeVisible()
  down.add('notifications')
  reads.length = 0
  const asked = () => reads.filter((p) => p === 'notifications').length
  await page.clock.fastForward(61_000) // its own refresh, once a minute
  await expect.poll(async () => { await page.clock.runFor(500); return asked() }).toBe(2)
  await page.clock.runFor(1_000)
  await expect(panel(page).getByText('Julie t’invite au parc')).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
})

test('« Tout marquer comme lu » refused or offline says so by the button, which is off while it runs (320 px)', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const seen = { notifications: [note] as unknown[] }
  await stub(page, new Set(), { notifications: seen })
  let answer = (_status: number) => {}
  await page.route('**/api/notifications', async (r) => {
    const status = await new Promise<number>((ok) => { answer = ok })
    return r.fulfill({ status, json: status === 200 ? { ok: true } : { error: 'Un instant, puis réessaie.' } })
  })
  await page.goto('/rencontres')
  await bell(page).click()
  const all = panel(page).getByRole('button', { name: 'Tout marquer comme lu' })
  await all.click()
  await expect(all).toBeDisabled()
  answer(429)
  await expect(panel(page).getByRole('alert')).toHaveText('Un instant, puis réessaie.')
  await expect(panel(page).getByRole('alert')).toBeInViewport()
  await expect(all).toBeEnabled()
  await fits(page)
  // Closed and opened again, a refusal already read is not repeated.
  await bell(page).click()
  await bell(page).click()
  await expect(all).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
  // No network: refused at once, in our own words. (Dropped here, because a stubbed route answers even when offline.)
  await page.route('**/api/notifications', (r) => r.abort('internetdisconnected'), { times: 1 })
  await context.setOffline(true)
  await all.click()
  await expect(panel(page).getByRole('alert')).toHaveText('Ça n’a pas marché. Réessaie.')
  await context.setOffline(false)
  await all.click()
  await expect(all).toBeDisabled()
  seen.notifications = [{ ...note, read_at: note.created_at + 60 }]
  answer(200)
  await expect(all).toHaveCount(0)
  await expect(panel(page).getByText('Déjà lu')).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
})

const PUSH_OFF = 'Pas encore branchées sur téléphone. Tout reste dans la cloche, en haut.'

test('the notifications card with health failing never says the phone is not set up; the retry gets the real answer', async ({ page }) => {
  const down = new Set(['health'])
  await stub(page, down)
  await page.goto('/compte?tab=notifications')
  await expect(retry(page)).toBeVisible()
  await expect(alert(page)).toHaveCount(1)
  await expect(page.getByText(PUSH_OFF)).toHaveCount(0)
  down.clear()
  await retry(page).click()
  await expect(page.getByText(PUSH_OFF)).toBeVisible() // this server really has no push key
  await expect(alert(page)).toHaveCount(0)
})

test('« Mon calendrier » with its read failing keeps its card and title, and the retry brings the link button', async ({ page }) => {
  const down = new Set(['cal-link'])
  await stub(page, down, { 'cal-link': { token: null } })
  await page.goto('/compte?tab=calendar')
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Mon calendrier' }) })
  await expect(card.getByRole('button', { name: 'Réessayer' })).toBeVisible()
  await expect(alert(page)).toHaveCount(1)
  await expect(card.getByRole('button', { name: 'Obtenir mon lien' })).toHaveCount(0) // unknown, so not offered
  down.clear()
  await retry(page).click()
  await expect(card.getByRole('button', { name: 'Obtenir mon lien' })).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
})

test('a trial has no « Mon calendrier » card, and never asks for the link', async ({ page }) => {
  const reads = await stub(page, new Set(['cal-link']), { 'auth/me': { signedIn: true, email: null, displayName: 'Marc', household: { id: 'h', name: 'Les Jeanson', tz: 'America/Toronto' }, mail: false, demo: true } })
  await page.goto('/compte?tab=calendar')
  await expect(page.locator('h1').first()).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Mon calendrier' })).toHaveCount(0)
  expect(reads).not.toContain('cal-link')
})
