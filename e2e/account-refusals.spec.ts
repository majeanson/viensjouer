import { expect, test, type Locator, type Page } from '@playwright/test'

// Compte: each action says how it went beside its own control. A refusal is one alert with the server's own sentence, or ours when
// the server never answered (never the browser's English); a success is a quiet status. API stubbed.
const FR = 'Ça n’a pas marché. Réessaie.'
const WRONG = 'Le mot de passe actuel n’est pas bon.'

type Answer = 'ok' | 'drop' | { refuse: string }

// `next` is what the server does with the coming writes; after `wait()` they stay unanswered until the function it returns is called.
async function open(page: Page, path: string) {
  let hold = Promise.resolve()
  const server = {
    next: 'ok' as Answer,
    writes: [] as { path: string; body: unknown }[],
    wait() {
      let letGo = () => {}
      hold = new Promise<void>((res) => (letGo = res))
      return () => letGo()
    },
  }
  await page.route('**/api/**', async (r) => {
    const req = r.request()
    const at = new URL(req.url()).pathname.replace('/api/', '')
    if (req.method() !== 'GET') {
      server.writes.push({ path: `${req.method()} ${at}`, body: req.postData() ? req.postDataJSON() : null })
      const answer = server.next
      await hold
      if (answer === 'drop') return r.abort('failed')
      if (answer !== 'ok') return r.fulfill({ status: 401, json: { error: answer.refuse } })
      return r.fulfill({ json: { ok: true, to: 'm@example.com' } })
    }
    if (at === 'auth/me') return r.fulfill({ json: { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: true, demo: false, remindHost: true, notifyAnswers: false, weeklyDigest: false } })
    if (at === 'health') return r.fulfill({ json: { ok: true, mail: true, photos: false } })
    return r.fulfill({ json: {} })
  })
  await page.goto(path)
  return server
}
// One alert on the page, with exactly these words, on screen and right under its control.
async function saidUnder(page: Page, control: Locator, words: string) {
  const alert = page.getByRole('alert')
  await expect(alert).toHaveText(words)
  await expect(alert).toBeInViewport()
  const a = await alert.boundingBox()
  const c = await control.boundingBox()
  const gap = a!.y - (c!.y + c!.height)
  expect(gap).toBeGreaterThanOrEqual(0)
  expect(gap).toBeLessThan(60)
}

test('a refused password is an alert and keeps what is typed; the next try clears it, succeeds quietly and empties the fields', async ({ page }) => {
  const server = await open(page, '/compte?tab=security')
  const current = page.locator('input[name=current]')
  const next = page.locator('input[name=next]')
  const change = page.getByRole('button', { name: 'Changer', exact: true })
  await current.fill('pas-le-bon')
  await next.fill('un-nouveau-mot')
  server.next = { refuse: WRONG }
  await change.click()
  await saidUnder(page, change, WRONG)
  await expect(current).toHaveValue('pas-le-bon')
  await expect(next).toHaveValue('un-nouveau-mot')

  const letGo = server.wait()
  server.next = 'ok'
  await current.fill('le-bon-mot')
  await change.click()
  await expect(change).toBeDisabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  letGo()
  await expect(page.getByRole('status').filter({ hasText: 'Mot de passe changé.' })).toBeVisible()
  await expect(change).toBeEnabled()
  await expect(current).toHaveValue('')
  await expect(next).toHaveValue('')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(server.writes.map((w) => w.body)).toEqual([{ current: 'pas-le-bon', next: 'un-nouveau-mot' }, { current: 'le-bon-mot', next: 'un-nouveau-mot' }])
})

test('« Me déconnecter partout » that never reaches the server says so in our words, by its button @webkit', async ({ page }) => {
  const server = await open(page, '/compte?tab=security')
  const button = page.getByRole('button', { name: 'Me déconnecter partout' })
  const letGo = server.wait()
  server.next = 'drop'
  await button.click()
  await expect(button).toBeDisabled()
  letGo()
  await saidUnder(page, button, FR)
  server.next = 'ok'
  await button.click()
  await expect(page.getByRole('status').filter({ hasText: 'Les autres appareils sont déconnectés.' })).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a test email that worked, then fails: no « Courriel envoyé » left beside the refusal', async ({ page }) => {
  const server = await open(page, '/compte')
  await page.locator('summary', { hasText: 'Courriels et rappels' }).click()
  const button = page.getByRole('button', { name: 'M’envoyer un courriel d’essai' })
  const sent = page.getByText('Courriel envoyé à m@example.com.')
  await button.click()
  await expect(sent).toBeVisible()
  server.next = { refuse: 'Le courriel n’est pas parti. Réessaie plus tard.' }
  await button.click()
  await saidUnder(page, button, 'Le courriel n’est pas parti. Réessaie plus tard.')
  await expect(sent).toHaveCount(0)
})

test('a refused email preference is said under its own checkbox, which keeps the server’s value', async ({ page }) => {
  const server = await open(page, '/compte')
  await page.locator('summary', { hasText: 'Courriels et rappels' }).click()
  const answers = page.locator('label.check', { hasText: 'Me prévenir quand une famille répond' })
  server.next = 'drop'
  await answers.getByRole('checkbox').click()
  await saidUnder(page, answers, FR)
  await expect(answers.getByRole('checkbox')).not.toBeChecked()
  await expect(answers.getByRole('checkbox')).toBeEnabled()
  const reminder = page.locator('label.check', { hasText: 'Me rappeler la veille' })
  server.next = { refuse: 'Trop de demandes.' }
  await reminder.getByRole('checkbox').click()
  await saidUnder(page, reminder, 'Trop de demandes.')
  await expect(reminder.getByRole('checkbox')).toBeChecked()
  expect(server.writes.map((w) => w.body)).toEqual([{ notifyAnswers: true }, { remindHost: false }])
})

test('a first name that is not saved says so under the field, never « Enregistré », and a later save takes it away', async ({ page }) => {
  const server = await open(page, '/compte')
  const field = page.locator('input[name=displayName]')
  server.next = 'drop'
  await field.fill('Marco')
  await saidUnder(page, field, FR)
  await expect(page.getByText('Enregistré.')).toHaveCount(0)
  server.next = 'ok'
  await field.fill('Marcel')
  await expect(page.getByText('Enregistré.')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('a refused erase shows only in its own row, beside a first name that failed too', async ({ page }) => {
  const server = await open(page, '/compte')
  server.next = 'drop'
  await page.locator('input[name=displayName]').fill('Marco')
  await expect(page.locator('#sec-profile .notice--err')).toHaveText(FR)
  await page.locator('#sec-data > summary').click()
  const form = page.locator('form', { has: page.getByRole('button', { name: 'Tout effacer' }) })
  await form.locator('input[name=password]').fill('pas-le-bon')
  await form.getByRole('checkbox').check()
  await expect(form.locator('.notice--err')).toHaveCount(0)
  server.next = { refuse: 'Mot de passe incorrect.' }
  await form.getByRole('button', { name: 'Tout effacer' }).click()
  await expect(form.getByRole('alert')).toHaveText('Mot de passe incorrect.')
  await expect(form.locator('input[name=password]')).toHaveValue('pas-le-bon')
  await expect(form.getByRole('checkbox')).toBeChecked()
  // the profile row still says its own failure, and nothing of the erase
  await page.locator('#sec-profile > summary').click()
  await expect(page.locator('#sec-profile').getByRole('alert')).toHaveText(FR)
  expect(server.writes.at(-1)).toEqual({ path: 'DELETE household', body: { password: 'pas-le-bon' } })
})
