import { expect, test, type Page } from '@playwright/test'
import { child, fam } from './fixtures'

// An existing friend family, child or group saves itself as it is edited, with no « Enregistrer ». « Retour » and Escape close the sheet
// only when nothing was left behind by a save that failed: otherwise it stays open, says why, and offers to retry or to leave anyway.
const OURS = 'Ça n’a pas marché. Réessaie.'
const THEIRS = 'Tu as atteint la limite pour aujourd’hui.'

type Body = Record<string, unknown>
type Mode = 'ok' | 'refuse' | 'drop'
// `mode` is read when a write arrives; after `hold()` the writes stay unanswered until the function it returns is called.
async function open(page: Page, path: string) {
  let wait = Promise.resolve()
  const server = {
    mode: 'ok' as Mode,
    writes: [] as { path: string; body: Body }[],
    hold() {
      let letGo = () => {}
      wait = new Promise<void>((ok) => { letGo = ok })
      return () => { wait = Promise.resolve(); letGo() }
    },
  }
  await page.route('**/api/**', async (r) => {
    const req = r.request()
    const at = new URL(req.url()).pathname.replace('/api/', '')
    if (req.method() !== 'GET') {
      server.writes.push({ path: `${req.method()} ${at}`, body: req.postDataJSON() as Body })
      const mode = server.mode
      await wait
      if (mode === 'drop') return r.abort('internetdisconnected')
      if (mode === 'refuse') return r.fulfill({ status: 400, json: { error: THEIRS } })
      return r.fulfill({ json: { ok: true } })
    }
    const reads: Record<string, unknown> = {
      health: { ok: true, mail: false, photos: false, invite: false },
      'auth/me': { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: false, demo: false },
      children: { children: [child] },
      families: { families: [fam('f1', 'Léa', 'Julie'), fam('f2', 'Zoé', 'Anne')] },
      groups: { groups: [{ id: 'g1', name: 'La garderie', families: ['f1'] }] },
      'shared-circles': { circles: [] },
      circle: { children: [], book: [] },
      encounters: { encounters: [], invitations: [] },
    }
    return r.fulfill({ json: reads[at] ?? {} })
  })
  await page.goto(path)
  return server
}

const openRow = async (list: ReturnType<Page['locator']>) => {
  const row = list.locator('details.friend').first()
  await expect(row).toBeVisible()
  if (!(await row.evaluate((d) => (d as HTMLDetailsElement).open))) await row.locator('summary').first().click()
  await row.getByRole('button', { name: 'Modifier', exact: true }).click()
}
const forms = [
  { name: 'friend', page: '/amis', write: 'PATCH families', title: 'Léa', field: 'allergies', openSheet: (page: Page) => openRow(page.locator('#root')) },
  { name: 'child', page: '/enfants', write: 'PATCH children', title: 'Noé', field: 'firstName', openSheet: (page: Page) => page.getByRole('button', { name: 'Modifier', exact: true }).click() },
  {
    name: 'group',
    page: '/amis',
    write: 'PATCH groups',
    title: 'La garderie',
    field: 'name',
    async openSheet(page: Page) {
      const list = page.getByRole('dialog', { name: 'Groupes' })
      if (!(await list.isVisible())) await page.getByRole('button', { name: 'Groupes' }).click()
      await openRow(list)
    },
  },
]
type Form = (typeof forms)[number]

const sheet = (page: Page, f: Form) => page.getByRole('dialog', { name: f.title, exact: true })
const input = (page: Page, f: Form) => sheet(page, f).locator(`input[name=${f.field}]`)
const back = (page: Page, f: Form) => sheet(page, f).getByRole('button', { name: 'Retour' })
const retry = (page: Page, f: Form) => sheet(page, f).getByRole('button', { name: 'Réessayer' })
const leave = (page: Page, f: Form) => sheet(page, f).getByRole('button', { name: 'Fermer sans enregistrer' })
const bar = (page: Page, f: Form) => sheet(page, f).getByRole('status')
const PAUSE = 1200 // longer than the autosave delay

// Still open with what was typed, and one alert in the whole document, whole on the screen, with its two buttons.
async function stays(page: Page, f: Form, typed: string, words: string) {
  await expect(sheet(page, f).getByRole('alert')).toHaveText(words)
  await expect(page.locator('[role=alert]')).toHaveCount(1)
  await expect(sheet(page, f).getByRole('alert')).toBeInViewport({ ratio: 1 })
  await expect(retry(page, f)).toBeInViewport({ ratio: 1 })
  await expect(leave(page, f)).toBeInViewport({ ratio: 1 })
  await expect(input(page, f)).toHaveValue(typed)
}

for (const f of forms) {
  test(`${f.name}: a refused save keeps the sheet open on Retour; a retry that works lets it close`, async ({ page }) => {
    const server = await open(page, f.page)
    await f.openSheet(page)
    server.mode = 'refuse'
    await input(page, f).fill('Arachides')
    await back(page, f).click()
    await stays(page, f, 'Arachides', THEIRS)

    await retry(page, f).click() // refused again: still said, once
    await expect.poll(() => server.writes.length).toBe(2)
    await stays(page, f, 'Arachides', THEIRS)
    await expect(bar(page, f)).toHaveText('') // answered, and not said twice

    server.mode = 'ok'
    await retry(page, f).click()
    await expect(page.locator('[role=alert]')).toHaveCount(0)
    await expect(leave(page, f)).toHaveCount(0)
    await expect(bar(page, f)).toHaveText('Enregistré.')
    await expect(sheet(page, f)).toBeFocused() // the button that had the focus is gone
    await back(page, f).click()
    await expect(sheet(page, f)).toHaveCount(0)
    expect(server.writes.map((w) => w.path)).toEqual([f.write, f.write, f.write])
    expect(server.writes[2].body).toMatchObject({ [f.field]: 'Arachides' })
  })

  test(`${f.name}: a delayed save that already failed is tried again on Retour, then said`, async ({ page }) => {
    const server = await open(page, f.page)
    await f.openSheet(page)
    server.mode = 'refuse'
    await input(page, f).fill('Arachides')
    await expect(bar(page, f)).toHaveText(OURS) // the bar, as before
    await back(page, f).click()
    await stays(page, f, 'Arachides', THEIRS)
    expect(server.writes).toHaveLength(2)
  })

  test(`${f.name}: Fermer sans enregistrer closes and sends nothing more; the next edit starts clean`, async ({ page }) => {
    const server = await open(page, f.page)
    await f.openSheet(page)
    server.mode = 'refuse'
    await input(page, f).fill('Arachides')
    await back(page, f).click()
    await stays(page, f, 'Arachides', THEIRS)
    await input(page, f).fill('Noix') // a new change is waiting too
    await leave(page, f).click()
    await expect(sheet(page, f)).toHaveCount(0)
    await page.waitForTimeout(PAUSE)
    expect(server.writes).toHaveLength(1)

    await f.openSheet(page)
    await expect(input(page, f)).not.toHaveValue('Noix')
    await expect(page.locator('[role=alert]')).toHaveCount(0)
    await expect(bar(page, f)).toHaveText('')
    await back(page, f).click()
    await expect(sheet(page, f)).toHaveCount(0)
    expect(server.writes).toHaveLength(1)
  })

  test(`${f.name}: Escape behaves like Retour`, async ({ page }) => {
    const server = await open(page, f.page)
    await f.openSheet(page)
    server.mode = 'refuse'
    await input(page, f).fill('Arachides')
    await page.keyboard.press('Escape')
    await stays(page, f, 'Arachides', THEIRS)
    server.mode = 'ok'
    await page.keyboard.press('Escape')
    await expect(sheet(page, f)).toHaveCount(0)
    expect(server.writes).toHaveLength(2)
    // One sheet at a time: the list of groups under the group is still there.
    await expect(page.getByRole('dialog')).toHaveCount(f.name === 'group' ? 1 : 0)
  })

  test(`${f.name}: a slow save that fails after Retour is still said`, async ({ page }) => {
    const server = await open(page, f.page)
    await f.openSheet(page)
    server.mode = 'refuse'
    const answer = server.hold()
    await input(page, f).fill('Arachides')
    await expect.poll(() => server.writes.length).toBe(1)
    await back(page, f).click()
    await page.waitForTimeout(300)
    await expect(sheet(page, f)).toBeVisible()
    answer()
    await stays(page, f, 'Arachides', THEIRS)
    expect(server.writes).toHaveLength(1) // it was just tried: said at once, not sent twice
  })
}

const [friend, , group] = forms

test('offline: said in our words, nothing leaves by itself, and typing again then saving clears it', async ({ page, context }) => {
  const server = await open(page, friend.page)
  await friend.openSheet(page)
  server.mode = 'drop'
  await context.setOffline(true)
  await input(page, friend).fill('Arachides')
  await back(page, friend).click()
  await stays(page, friend, 'Arachides', OURS)
  const tried = server.writes.length
  server.mode = 'ok'
  await context.setOffline(false)
  await page.waitForTimeout(PAUSE)
  expect(server.writes).toHaveLength(tried)
  await input(page, friend).fill('Arachides et noix')
  await expect(page.locator('[role=alert]')).toHaveCount(0)
  await expect(bar(page, friend)).toHaveText('Enregistré.')
  expect(server.writes.at(-1)!.body).toMatchObject({ allergies: 'Arachides et noix' })
})

test('an older save that ends late does not count for newer typing, which is sent after it', async ({ page }) => {
  const server = await open(page, friend.page)
  await friend.openSheet(page)
  const answer = server.hold()
  await input(page, friend).fill('Arachides')
  await expect.poll(() => server.writes.length).toBe(1)
  await input(page, friend).fill('Arachides et noix')
  server.mode = 'refuse' // for the newer one
  await page.waitForTimeout(PAUSE)
  expect(server.writes).toHaveLength(1) // one at a time, so the older can never land on top of the newer
  answer()
  await expect(bar(page, friend)).toHaveText(OURS)
  await back(page, friend).click()
  await stays(page, friend, 'Arachides et noix', THEIRS)
  expect(server.writes.at(-1)!.body).toMatchObject({ allergies: 'Arachides et noix' })
})

test('a failed save, then an emptied required name: the sheet stays, and a retry says which field is wrong', async ({ page }) => {
  const server = await open(page, friend.page)
  await friend.openSheet(page)
  server.mode = 'refuse'
  await input(page, friend).fill('Arachides')
  await back(page, friend).click()
  await stays(page, friend, 'Arachides', THEIRS)
  await sheet(page, friend).locator('input[name=parentName]').fill('')
  await back(page, friend).click()
  await page.waitForTimeout(300)
  await expect(sheet(page, friend)).toBeVisible()
  await retry(page, friend).click()
  await expect(sheet(page, friend).getByText('À remplir.')).toBeVisible()
  expect(server.writes).toHaveLength(1)
})

test('group: a family ticked while the save is refused is kept and sent by the retry', async ({ page }) => {
  const server = await open(page, group.page)
  await group.openSheet(page)
  server.mode = 'refuse'
  const zoe = sheet(page, group).getByRole('checkbox', { name: /Zoé/ })
  await zoe.check()
  await back(page, group).click()
  await stays(page, group, 'La garderie', THEIRS)
  await expect(zoe).toBeChecked()
  server.mode = 'ok'
  await retry(page, group).click()
  await expect(page.locator('[role=alert]')).toHaveCount(0)
  expect(server.writes.at(-1)!.body).toMatchObject({ id: 'g1', families: ['f1', 'f2'] })
})

test('at 320 px, from the bottom of the form, the alert and its buttons come into view with nothing off the side @webkit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  const server = await open(page, friend.page)
  await friend.openSheet(page)
  server.mode = 'refuse'
  await input(page, friend).fill('Arachides')
  await sheet(page, friend).evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await back(page, friend).click()
  await stays(page, friend, 'Arachides', THEIRS)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  expect(await sheet(page, friend).evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320)
})
