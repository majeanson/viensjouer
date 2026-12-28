import { expect, test, type Page } from '@playwright/test'
import { PNG, child, enc, fam } from './fixtures'

// The two forms of /rencontres/nouvelle when the send fails: one alert by the button (which sits at the end of a long page), the
// server's words or ours, nothing lost, nothing sent later, and never two of the same thing.
const OURS = 'Ça n’a pas marché. Réessaie.'
const THEIRS = 'Trop de rencontres aujourd’hui.'
const END_AFTER = 'La fin doit venir après le début, le même jour.'

type Body = Record<string, unknown>
// `ok` creates, `refuse` is the server's own answer, `drop` loses the request on the way.
async function open(page: Page) {
  const server = { mode: 'ok' as 'ok' | 'refuse' | 'drop', wait: null as Promise<void> | null, writes: [] as { path: string; body: Body | null }[] }
  await page.route('**/api/**', async (r) => {
    const req = r.request()
    const url = new URL(req.url())
    const path = url.pathname.replace('/api/', '')
    if (req.method() !== 'GET') {
      server.writes.push({ path, body: path === 'cover' ? null : (req.postDataJSON() as Body) })
      if (server.wait) await server.wait
      if (server.mode === 'drop') return r.abort('internetdisconnected')
      if (server.mode === 'refuse') return r.fulfill({ status: 400, json: { error: THEIRS } })
      return r.fulfill({ status: 201, json: { id: 'e1', ids: ['e1'] } })
    }
    const reads: Record<string, unknown> = {
      health: { ok: true, mail: false, photos: true, invite: false },
      'auth/me': { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: false, demo: false },
      children: { children: [child] },
      families: { families: [fam('f1', 'Léa', 'Julie'), fam('f2', 'Zoé', 'Anne')] },
      groups: { groups: [] },
      'shared-circles': { circles: [] },
      places: { places: [] },
      windows: { windows: [] },
      calendar: { items: [], birthdays: [], today: '2030-01-01' },
      circle: { children: [], book: [] },
      'home-card': { card: null },
      encounters: url.searchParams.get('id') ? { encounter: { ...enc(), cover: null, show_guests: true }, invitations: [], messages: [], relais: [], souvenirs: [], changes: [], bring: [] } : { encounters: [], invitations: [] },
    }
    return r.fulfill({ json: reads[path] ?? {} })
  })
  await page.goto('/rencontres/nouvelle')
  return server
}

const forms = [
  {
    name: 'plan',
    path: 'encounters',
    lands: /\/rencontres\/e1$/,
    chunk: '**/pages/EncounterDetail.tsx*',
    send: (page: Page) => page.getByRole('button', { name: 'Inviter', exact: true }),
    async fill(page: Page) {
      await page.getByRole('checkbox', { name: /Léa/ }).check()
      await page.getByRole('button', { name: 'Dimanche 10 h' }).click()
      await page.getByRole('button', { name: 'Proposer d’autres moments' }).click()
      await page.locator('input[name=place]').fill('Parc Molson')
      await page.getByText('Plus d’options', { exact: true }).click()
      await page.locator('textarea[name=note]').fill('Apportez vos bottes')
      await page.getByLabel('Image (facultatif)').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG })
    },
    async kept(page: Page) {
      await expect(page.getByRole('checkbox', { name: /Léa/ })).toBeChecked()
      await expect(page.locator('input[name=startsAt]')).toHaveValue(/T10:00$/)
      await expect(page.locator('input[name=slot0]')).toHaveValue(/T10:00$/)
      await expect(page.locator('input[name=place]')).toHaveValue('Parc Molson')
      await expect(page.locator('textarea[name=note]')).toHaveValue('Apportez vos bottes')
      expect(await page.getByLabel('Image (facultatif)').evaluate((el: HTMLInputElement) => el.files?.length)).toBe(1)
    },
    sends: { place: 'Parc Molson', note: 'Apportez vos bottes', invite: ['f1'], slots: [expect.any(Number)] } as Body,
    after: ['cover'], // the picture, once, after the rencontre exists
  },
  {
    name: 'fenêtre',
    path: 'windows',
    lands: /\/rencontres$/,
    chunk: '**/pages/TwoPane.tsx*',
    send: (page: Page) => page.getByRole('button', { name: 'Envoyer la fenêtre' }),
    async fill(page: Page) {
      await page.getByRole('tab', { name: 'Je suis libre, qui veut venir ?' }).click()
      await page.getByRole('checkbox', { name: /Léa/ }).check()
      await page.locator('input[type=time]').first().fill('14:15')
      await page.locator('input[name=note]').fill('Au parc ou chez nous')
    },
    async kept(page: Page) {
      await expect(page.getByRole('checkbox', { name: /Léa/ })).toBeChecked()
      await expect(page.locator('input[name=startsAt]')).toHaveValue(/T14:15$/)
      await expect(page.locator('input[name=note]')).toHaveValue('Au parc ou chez nous')
    },
    sends: { note: 'Au parc ou chez nous', families: ['f1'] } as Body,
    after: [] as string[],
  },
]

// One alert on the page, whole on the screen, right by the button, and over neither the button nor the phone's tabs.
async function saidByTheButton(page: Page, words: string, send: ReturnType<Page['locator']>) {
  const alert = page.getByRole('alert')
  await expect(alert).toHaveText(words)
  await expect(alert).toBeInViewport({ ratio: 1 })
  await expect(send).toBeInViewport({ ratio: 1 })
  const [a, b, tabs] = [await alert.boundingBox(), await send.boundingBox(), await page.locator('.nav').boundingBox()]
  expect(a!.y).toBeGreaterThanOrEqual(b!.y + b!.height)
  expect(a!.y - (b!.y + b!.height)).toBeLessThan(60)
  expect(a!.y + a!.height).toBeLessThanOrEqual(tabs!.y)
}

for (const f of forms) {
  for (const w of [
    { fails: 'refused by the server', mode: 'refuse', says: THEIRS },
    { fails: 'lost on the way', mode: 'drop', says: OURS },
    { fails: 'sent offline', mode: 'drop', says: OURS },
  ] as const) {
    test(`${f.name}, ${w.fails}: said by the button, everything stays, and trying again works`, async ({ page, context }) => {
      const server = await open(page)
      await f.fill(page)
      const send = f.send(page)
      server.mode = w.mode
      if (w.fails === 'sent offline') await context.setOffline(true)
      await send.click()
      await saidByTheButton(page, w.says, send)
      await expect(send).toBeEnabled()
      await f.kept(page)
      server.mode = 'ok'
      if (w.fails === 'sent offline') {
        await context.setOffline(false)
        await page.waitForTimeout(500) // the network is back: nothing may leave by itself
      }
      expect(server.writes.map((x) => x.path)).toEqual([f.path])

      let answer = () => {}
      server.wait = new Promise((ok) => { answer = ok })
      await send.click()
      await expect(send).toBeDisabled()
      await expect(page.getByRole('alert')).toHaveCount(0) // the old words leave with the new attempt
      answer()
      await expect(page).toHaveURL(f.lands)
      await expect.poll(() => server.writes.map((x) => x.path)).toEqual([f.path, f.path, ...f.after])
      expect(server.writes[1].body).toEqual(server.writes[0].body)
      expect(server.writes[1].body).toMatchObject(f.sends)
      await expect(page.getByRole('alert')).toHaveCount(0)
    })
  }

  test(`${f.name}: a double tap, then a tap while the next page loads, still make one`, async ({ page }) => {
    let load = () => {}
    const loaded = new Promise<void>((ok) => { load = ok })
    await page.route(f.chunk, async (r) => { await loaded; await r.continue() })
    const server = await open(page)
    await f.fill(page)
    const send = f.send(page)
    await send.dblclick()
    await expect.poll(() => server.writes.map((x) => x.path)).toEqual([f.path, ...f.after])
    await expect(send).toBeEnabled()
    await send.click()
    load()
    await expect(page).toHaveURL(f.lands)
    await expect(send).toHaveCount(0)
    expect(server.writes.map((x) => x.path)).toEqual([f.path, ...f.after])
  })

  test(`${f.name}: at 320 px a refusal is on the screen, beside the button @webkit`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    const server = await open(page)
    await f.fill(page)
    server.mode = 'refuse'
    await f.send(page).click()
    await saidByTheButton(page, THEIRS, f.send(page))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  })
}

test('an end before the start is said by the button too, and nothing is sent', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const server = await open(page)
  await forms[0].fill(page)
  await page.getByLabel('Jusqu’à (facultatif)').fill('09:00')
  const send = forms[0].send(page)
  await send.click()
  await saidByTheButton(page, END_AFTER, send)
  await forms[0].kept(page)
  expect(server.writes).toEqual([])
  await page.getByLabel('Jusqu’à (facultatif)').fill('12:00')
  await send.click()
  await expect(page).toHaveURL(/\/rencontres\/e1$/)
})
