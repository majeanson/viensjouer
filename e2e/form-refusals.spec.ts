import { expect, test, type Page } from '@playwright/test'

// The forms outside the app (sign in, sign up, the trial, /oubli, /reinitialiser, /garder, /rejoindre) when the server never answers:
// our own sentence, never the browser's English « Failed to fetch » (Chromium) or « Load failed » (WebKit). A server's refusal keeps its words.
const FR = 'Ça n’a pas marché. Réessaie.'
const EN = 'That did not work. Try again.'
const WRONG = 'Courriel ou mot de passe incorrect.'

// `drop` loses every write on the way; `refuse` is the server's own answer to them.
async function open(page: Page, path: string, me: Record<string, unknown> = { signedIn: false }) {
  const server = { drop: false, refuse: '', writes: [] as { path: string; body: Record<string, unknown> | null }[] }
  let account = me
  await page.route('**/api/**', (r) => {
    const req = r.request()
    const at = new URL(req.url()).pathname.replace('/api/', '')
    if (req.method() !== 'GET') {
      server.writes.push({ path: at, body: req.postData() ? (req.postDataJSON() as Record<string, unknown>) : null })
      if (server.drop) return r.abort('failed')
      if (server.refuse) return r.fulfill({ status: 401, json: { error: server.refuse } })
      if (at !== 'auth/forgot') account = { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: true, demo: false }
      return r.fulfill({ json: { ok: true } })
    }
    const reads: Record<string, unknown> = {
      health: { ok: true, mail: true, photos: false, invite: false },
      'auth/me': account,
      join: { household: 'Les Jeanson', inviter: 'Marc' },
      children: { children: [] },
      families: { families: [] },
      groups: { groups: [] },
      'shared-circles': { circles: [] },
      windows: { windows: [] },
      calendar: { items: [], birthdays: [], today: '2030-01-01' },
      circle: { children: [], book: [] },
      encounters: { encounters: [], invitations: [] },
    }
    return r.fulfill({ json: reads[at] ?? {} })
  })
  await page.goto(path)
  return server
}
async function onlyAlert(page: Page, words: string) {
  await expect(page.getByRole('alert')).toHaveText(words) // one alert on the page, with exactly these words
  await expect(page.getByRole('alert')).toBeInViewport()
  await expect(page.locator('body')).not.toContainText(/Failed to fetch|Load failed/)
}

for (const w of [
  { locale: 'fr-CA', send: 'Entrer', says: FR },
  { locale: 'en-CA', send: 'Enter', says: EN },
]) {
  test.describe(`signing in, ${w.locale}`, () => {
    test.use({ locale: w.locale })
    test('a dropped request is said in the language of the page, and trying again works with the email still typed @webkit', async ({ page }) => {
      const server = await open(page, '/')
      server.drop = true
      const email = page.locator('input[name=email]')
      await email.fill('m@example.com')
      await page.locator('input[name=password]').fill('un-bon-mot-de-passe')
      const send = page.getByRole('button', { name: w.send, exact: true })
      await send.click()
      await onlyAlert(page, w.says)
      await expect(email).toHaveValue('m@example.com')
      server.drop = false
      await send.click()
      await expect(page).toHaveURL(/\/rencontres$/)
      expect(server.writes).toEqual([1, 2].map(() => ({ path: 'auth/login', body: { email: 'm@example.com', password: 'un-bon-mot-de-passe' } })))
    })
  })
}

test('a wrong password still shows the server’s own sentence', async ({ page }) => {
  const server = await open(page, '/')
  server.refuse = WRONG
  await page.locator('input[name=email]').fill('m@example.com')
  await page.locator('input[name=password]').fill('pas-le-bon')
  await page.getByRole('button', { name: 'Entrer', exact: true }).click()
  await onlyAlert(page, WRONG)
})

test('a dropped signup and a dropped trial say so in our words, and the signup stays typed', async ({ page }) => {
  const server = await open(page, '/')
  server.drop = true
  await page.getByRole('tab', { name: 'Créer un compte' }).click()
  await page.locator('input[name=displayName]').fill('Marc')
  await page.locator('input[name=email]').fill('m@example.com')
  await page.locator('input[name=password]').fill('un-bon-mot-de-passe')
  await page.getByRole('button', { name: 'Créer mon compte', exact: true }).click()
  await onlyAlert(page, FR)
  await page.getByRole('button', { name: 'Essayer sans compte' }).click()
  await expect.poll(() => server.writes.map((x) => x.path)).toEqual(['auth/signup', 'demo'])
  await onlyAlert(page, FR)
  await expect(page.locator('input[name=displayName]')).toHaveValue('Marc')
  await expect(page.locator('input[name=email]')).toHaveValue('m@example.com')
})

test('/oubli: a dropped request says so in our words and keeps the email; trying again sends it', async ({ page }) => {
  const server = await open(page, '/oubli')
  server.drop = true
  const email = page.locator('input[name=email]')
  await email.fill('m@example.com')
  const send = page.locator('form button.btn--primary')
  await send.click()
  await onlyAlert(page, FR)
  await expect(email).toHaveValue('m@example.com')
  server.drop = false
  await send.click()
  await expect(page.locator('form')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(server.writes.map((x) => x.body?.email)).toEqual(['m@example.com', 'm@example.com'])
})

for (const w of [
  { path: '/reinitialiser?t=abc', to: 'auth/reset', me: { signedIn: false } },
  { path: '/garder', to: 'demo/claim', me: { signedIn: true, displayName: 'Essai', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: false, demo: true } },
  { path: '/rejoindre?t=abc', to: 'join', me: { signedIn: false } },
]) {
  test(`${w.path}: a dropped request says so in our words, what is typed stays, and trying again works`, async ({ page }) => {
    const server = await open(page, w.path, w.me)
    server.drop = true
    const password = page.locator('input[name=password]')
    await password.fill('un-bon-mot-de-passe')
    if (w.to !== 'auth/reset') {
      await page.locator('input[name=displayName]').fill('Marc')
      await page.locator('input[name=email]').fill('m@example.com')
    }
    const send = page.locator('form button.btn--primary')
    await send.click()
    await onlyAlert(page, FR)
    await expect(password).toHaveValue('un-bon-mot-de-passe')
    server.drop = false
    await send.click()
    await expect(page).toHaveURL(/\/rencontres$/)
    expect(server.writes.map((x) => x.path)).toEqual([w.to, w.to])
  })
}
