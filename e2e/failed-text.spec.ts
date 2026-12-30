import { expect, test, type Page } from '@playwright/test'

// The words are fetched apart from the code (a dictionary per language, the privacy text). When one never arrives the
// page must say so with a way to try again, not stay blank or loading. The e2e server is Vite in dev, so a chunk is
// asked for by its source name (/src/i18n.fr.ts); each case checks that a request really was aborted.
const soon = Math.floor(Date.now() / 1000) + 3 * 86_400
const invitation = {
  alive: true,
  encounter: { id: 'e1', child_id: 'c1', kind: 'home', title: 'Chez nous après la sieste', starts_at: soon, ends_at: soon + 7200, place: 'Chez nous', address: null, note: null, status: 'proposed', details: {}, hereAt: null },
  host: { child_first_name: 'Noé', parent_name: 'Marc', household_name: 'Les Jeanson', tz: 'America/Toronto' },
  you: { parent_name: 'Julie', email: null, phone: null, child_first_name: 'Léa', allergies: null, reply: null, replyNote: null, remind: false, adults: null, kids: null, scope: 'family' },
  homeCard: null,
  relais: null,
  souvenirs: [],
  souvenirsOpen: false,
  photos: false,
  messages: [],
  series: [],
}

async function stub(page: Page) {
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname
    if (path.startsWith('/api/r/')) return r.fulfill({ json: invitation })
    return r.fulfill({ json: path === '/api/auth/me' ? { signedIn: false } : { ok: true, mail: false, photos: false, invite: false } })
  })
}

// Aborts one source file until `restore()`. `aborted` lists the requests the browser saw fail, `uncaught` what nobody caught.
async function cut(page: Page, file: string) {
  const aborted: string[] = []
  const uncaught: string[] = []
  const isIt = (url: URL) => url.pathname === `/src/${file}`
  page.on('requestfailed', (r) => void (isIt(new URL(r.url())) && aborted.push(r.url())))
  page.on('pageerror', (e) => uncaught.push(String(e)))
  await page.route(isIt, (r) => r.abort())
  return { aborted, uncaught, restore: () => page.unroute(isIt) }
}

const alert = (page: Page) => page.getByRole('alert')
const htmlLang = (page: Page) => page.evaluate(() => document.documentElement.lang)
const savedLang = (page: Page) => page.evaluate(() => localStorage.getItem('vj-lang'))

test('/ with the French words failing says so at 320 px, and « Réessayer » brings the page @webkit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await stub(page)
  const fr = await cut(page, 'i18n.fr.ts')
  await page.goto('/')
  await expect(alert(page)).toContainText('La page n’a pas pu charger.')
  const retry = alert(page).getByRole('button', { name: 'Réessayer' })
  await expect(retry).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  expect(await htmlLang(page)).toBe('fr')
  expect(fr.aborted.length).toBeGreaterThan(0)
  await fr.restore()
  await retry.click()
  await expect(page.getByRole('button', { name: 'Essayer sans compte' })).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
  expect(fr.uncaught).toEqual([])
})

test('an invitation link with the French words failing says so, then opens the invitation', async ({ page }) => {
  await stub(page)
  const fr = await cut(page, 'i18n.fr.more.ts')
  await page.goto('/r/h7kq-3wpm')
  await expect(alert(page)).toContainText('La page n’a pas pu charger.')
  expect(fr.aborted.length).toBeGreaterThan(0)
  await fr.restore()
  await alert(page).getByRole('button', { name: 'Réessayer' }).click()
  await expect(page.getByText('Chez nous après la sieste').first()).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/r/h7kq-3wpm')
  expect(fr.uncaught).toEqual([])
})

test.describe('a phone set to English', () => {
  test.use({ locale: 'en-CA' })
  test('gets the failure in English', async ({ page }) => {
    await stub(page)
    const en = await cut(page, 'i18n.en.ts')
    await page.goto('/')
    await expect(alert(page)).toContainText('The page could not load.')
    await expect(alert(page).getByRole('button', { name: 'Try again' })).toBeVisible()
    expect(await htmlLang(page)).toBe('en')
    expect(en.aborted.length).toBeGreaterThan(0)
    expect(en.uncaught).toEqual([])
  })
})

test('a switch to English that fails keeps the French page working, and the next press tries again', async ({ page }) => {
  await stub(page)
  const en = await cut(page, 'i18n.en.ts')
  await page.goto('/')
  const toEnglish = page.getByRole('button', { name: 'EN (English)' })
  await toEnglish.click()
  await expect.poll(() => en.aborted.length).toBe(1)
  await expect(toEnglish).toBeVisible()
  await expect.poll(() => htmlLang(page)).toBe('fr')
  expect(await savedLang(page)).not.toBe('en')
  await expect(alert(page)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Créer un compte' }).click()
  await expect(page.getByRole('button', { name: 'Créer mon compte' })).toBeVisible()
  await en.restore()
  await toEnglish.click()
  await expect(page.getByRole('button', { name: 'FR (français)' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create my account' })).toBeVisible()
  expect(await htmlLang(page)).toBe('en')
  expect(await savedLang(page)).toBe('en')
  expect(en.uncaught).toEqual([])
})

test('/confidentialite with its text failing keeps the title and the way home, and the retry brings the text', async ({ page }) => {
  await stub(page)
  const text = await cut(page, 'i18n.privacy.fr.ts')
  await page.goto('/confidentialite')
  await expect(alert(page)).toBeVisible()
  await expect(page.locator('[aria-busy=true]')).toHaveCount(0)
  await expect(page.locator('h1')).toBeVisible()
  await expect(page.locator('main a[href="/"]')).toBeVisible()
  expect(text.aborted.length).toBeGreaterThan(0)
  // The other language is another file: switching clears the error and shows its text.
  await page.getByRole('button', { name: 'EN (English)' }).click()
  await expect(page.locator('main .card').first()).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
  await page.getByRole('button', { name: 'FR (français)' }).click()
  await expect(alert(page)).toBeVisible()
  await expect(page.locator('main .card')).toHaveCount(0)
  await text.restore()
  await alert(page).getByRole('button', { name: 'Réessayer' }).click()
  await expect(page.locator('main .card').first()).toBeVisible()
  await expect(alert(page)).toHaveCount(0)
  expect(text.uncaught).toEqual([])
})
