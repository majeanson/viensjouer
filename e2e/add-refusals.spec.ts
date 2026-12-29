import { expect, test, type Page } from '@playwright/test'
import { PNG, child, fam } from './fixtures'

// Adding a friend family, a child or a group happens in a full-screen sheet that hides the page behind it: a refusal is said IN that
// sheet, once, in the server's words or ours. Nothing typed is lost, nothing is sent later, and never two of the same thing.
const OURS = 'Ça n’a pas marché. Réessaie.'
const THEIRS = 'Tu as atteint la limite pour aujourd’hui.'
const PHOTO_MISSED = /L’enfant est enregistré, mais pas sa photo/

type Body = Record<string, unknown>
// `ok` creates, `refuse` is the server's own answer, `drop` loses the request on the way. `photo` false refuses only the child's photo.
async function open(page: Page, path: string) {
  const server = { mode: 'ok' as 'ok' | 'refuse' | 'drop', photo: true, wait: null as Promise<void> | null, writes: [] as { path: string; body: Body | null }[] }
  await page.route('**/api/**', async (r) => {
    const req = r.request()
    const path = new URL(req.url()).pathname.replace('/api/', '')
    if (req.method() !== 'GET') {
      server.writes.push({ path, body: path === 'avatar' ? null : (req.postDataJSON() as Body) })
      if (server.wait) await server.wait
      if (server.mode === 'drop') return r.abort('internetdisconnected')
      if (server.mode === 'refuse' || (path === 'avatar' && !server.photo)) return r.fulfill({ status: 400, json: { error: THEIRS } })
      return r.fulfill({ status: 201, json: { id: 'n1' } })
    }
    const reads: Record<string, unknown> = {
      health: { ok: true, mail: false, photos: true, invite: false },
      'auth/me': { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: false, demo: false },
      children: { children: [child] },
      families: { families: [fam('f1', 'Léa', 'Julie'), fam('f2', 'Zoé', 'Anne')] },
      groups: { groups: [] },
      'shared-circles': { circles: [] },
      circle: { children: [], book: [] },
      encounters: { encounters: [], invitations: [] },
    }
    return r.fulfill({ json: reads[path] ?? {} })
  })
  await page.goto(path)
  return server
}

// The sheet on top: for a group, « Nouveau groupe » over « Groupes ».
const top = (page: Page) => page.getByRole('dialog').last()
const send = (page: Page) => top(page).getByRole('button', { name: 'Enregistrer' })

const forms = [
  {
    name: 'friend',
    page: '/amis',
    path: 'families',
    title: 'Nouvelle famille',
    openSheet: (page: Page) => page.getByRole('button', { name: 'Nouvelle famille' }).click(),
    async fill(page: Page) {
      await top(page).locator('input[name=childFirstName]').fill('Milo')
      await top(page).locator('input[name=parentName]').fill('Sophie')
      await top(page).locator('input[name=notes]').fill('Aime les camions')
    },
    async kept(page: Page) {
      await expect(top(page).locator('input[name=childFirstName]')).toHaveValue('Milo')
      await expect(top(page).locator('input[name=parentName]')).toHaveValue('Sophie')
      await expect(top(page).locator('input[name=notes]')).toHaveValue('Aime les camions')
    },
    sends: { childFirstName: 'Milo', parentName: 'Sophie', notes: 'Aime les camions' } as Body,
    after: [] as string[],
  },
  {
    name: 'child',
    page: '/enfants',
    path: 'children',
    title: 'Ajouter un enfant',
    openSheet: (page: Page) => page.getByRole('button', { name: 'Ajouter un enfant' }).click(),
    async fill(page: Page) {
      await top(page).locator('input[name=firstName]').fill('Milo')
      await top(page).locator('input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: PNG })
      await expect(top(page).getByRole('button', { name: 'Retirer la photo' })).toBeVisible()
    },
    async kept(page: Page) {
      await expect(top(page).locator('input[name=firstName]')).toHaveValue('Milo')
      await expect(top(page).getByRole('button', { name: 'Retirer la photo' })).toBeVisible()
    },
    sends: { firstName: 'Milo' } as Body,
    after: ['avatar'], // the photo, once, after the child exists
  },
  {
    name: 'group',
    page: '/amis',
    path: 'groups',
    title: 'Nouveau groupe',
    async openSheet(page: Page) {
      if (!(await page.getByRole('dialog', { name: 'Groupes' }).isVisible())) await page.getByRole('button', { name: 'Groupes' }).click()
      await page.getByRole('button', { name: 'Nouveau groupe' }).click()
    },
    async fill(page: Page) {
      await top(page).locator('input[name=name]').fill('La garderie')
      await top(page).getByRole('checkbox', { name: /Léa/ }).check()
    },
    async kept(page: Page) {
      await expect(top(page).locator('input[name=name]')).toHaveValue('La garderie')
      await expect(top(page).getByRole('checkbox', { name: /Léa/ })).toBeChecked()
      await expect(top(page).getByRole('checkbox', { name: /Zoé/ })).not.toBeChecked()
    },
    sends: { name: 'La garderie', families: ['f1'] } as Body,
    after: [] as string[],
  },
]

// One alert in the whole document (hidden ones count too), whole on the screen, in the sheet on top, with its button in view.
async function saidInTheSheet(page: Page, title: string, words: string) {
  await expect(top(page)).toHaveAccessibleName(title)
  const alert = top(page).getByRole('alert')
  await expect(alert).toHaveText(words)
  await expect(alert).toBeInViewport({ ratio: 1 })
  await expect(send(page)).toBeInViewport({ ratio: 1 })
  await expect(page.locator('[role=alert]')).toHaveCount(1)
  const [a, b] = [await alert.boundingBox(), await send(page).boundingBox()]
  expect(a!.y).toBeGreaterThanOrEqual(b!.y + b!.height) // under the bar, not behind it
}

for (const f of forms) {
  for (const w of [
    { fails: 'refused by the server', mode: 'refuse', says: THEIRS },
    { fails: 'lost on the way', mode: 'drop', says: OURS },
    { fails: 'sent offline', mode: 'drop', says: OURS },
  ] as const) {
    test(`${f.name}, ${w.fails}: said in the sheet, everything stays, and trying again works`, async ({ page, context }) => {
      const server = await open(page, f.page)
      await f.openSheet(page)
      await f.fill(page)
      server.mode = w.mode
      if (w.fails === 'sent offline') await context.setOffline(true)
      await send(page).click()
      await saidInTheSheet(page, f.title, w.says)
      await expect(send(page)).toBeEnabled()
      await f.kept(page)
      server.mode = 'ok'
      if (w.fails === 'sent offline') {
        await context.setOffline(false)
        await page.waitForTimeout(500) // the network is back: nothing may leave by itself
      }
      expect(server.writes.map((x) => x.path)).toEqual([f.path])

      let answer = () => {}
      server.wait = new Promise((ok) => { answer = ok })
      await send(page).click()
      await expect(send(page)).toBeDisabled()
      await expect(page.locator('[role=alert]')).toHaveCount(0) // the old words leave with the new attempt
      answer()
      await expect(page.getByRole('dialog', { name: f.title })).toHaveCount(0)
      expect(server.writes.map((x) => x.path)).toEqual([f.path, f.path, ...f.after])
      expect(server.writes[1].body).toEqual(server.writes[0].body)
      expect(server.writes[1].body).toMatchObject(f.sends)
      await expect(page.locator('[role=alert]')).toHaveCount(0)
    })
  }

  test(`${f.name}: a double tap makes one`, async ({ page }) => {
    const server = await open(page, f.page)
    await f.openSheet(page)
    await f.fill(page)
    let answer = () => {}
    server.wait = new Promise((ok) => { answer = ok })
    await send(page).dblclick()
    await expect(send(page)).toBeDisabled()
    answer()
    await expect(page.getByRole('dialog', { name: f.title })).toHaveCount(0)
    expect(server.writes.map((x) => x.path)).toEqual([f.path, ...f.after])
  })

  test(`${f.name}: closing the sheet takes the refusal away, on the page and when it opens again`, async ({ page }) => {
    const server = await open(page, f.page)
    await f.openSheet(page)
    await f.fill(page)
    server.mode = 'refuse'
    await send(page).click()
    await saidInTheSheet(page, f.title, THEIRS)
    await top(page).getByRole('button', { name: 'Retour' }).click()
    await expect(page.getByRole('dialog', { name: f.title })).toHaveCount(0)
    await expect(page.locator('[role=alert]')).toHaveCount(0)
    await f.openSheet(page)
    await expect(top(page)).toHaveAccessibleName(f.title)
    await expect(page.locator('[role=alert]')).toHaveCount(0)
  })

  test(`${f.name}: a refusal that comes after the sheet was closed is still said`, async ({ page }) => {
    const server = await open(page, f.page)
    await f.openSheet(page)
    await f.fill(page)
    server.mode = 'refuse'
    let answer = () => {}
    server.wait = new Promise((ok) => { answer = ok })
    await send(page).click()
    await top(page).getByRole('button', { name: 'Retour' }).click()
    await expect(page.getByRole('dialog', { name: f.title })).toHaveCount(0)
    answer()
    await expect(page.getByRole('alert')).toHaveText(THEIRS)
  })

  test(`${f.name}: at 320 px, sent from the bottom of the form, the refusal comes into view @webkit`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 400 })
    const server = await open(page, f.page)
    await f.openSheet(page)
    await f.fill(page)
    server.mode = 'refuse'
    await top(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await send(page).click()
    await saidInTheSheet(page, f.title, THEIRS)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    expect(await top(page).evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320)
  })
}

test('friend: « Importer une liste » takes the refusal away', async ({ page }) => {
  const server = await open(page, '/amis')
  await forms[0].openSheet(page)
  await forms[0].fill(page)
  server.mode = 'refuse'
  await send(page).click()
  await saidInTheSheet(page, forms[0].title, THEIRS)
  await top(page).getByRole('tab', { name: 'Importer une liste' }).click()
  await expect(page.locator('[role=alert]')).toHaveCount(0)
  await top(page).getByRole('tab', { name: 'Nouvelle famille' }).click()
  await expect(page.locator('[role=alert]')).toHaveCount(0)
})

test('child: a photo refused after a refused then accepted child is said on the page, once', async ({ page }) => {
  const server = await open(page, '/enfants')
  await forms[1].openSheet(page)
  await forms[1].fill(page)
  server.mode = 'refuse'
  await send(page).click()
  await saidInTheSheet(page, forms[1].title, THEIRS)
  server.mode = 'ok'
  server.photo = false
  await send(page).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveText(PHOTO_MISSED)
  expect(server.writes.map((x) => x.path)).toEqual(['children', 'children', 'avatar'])
})
