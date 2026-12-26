import { expect, test, type Page } from '@playwright/test'
import { child, enc, fam, inv, PNG } from './fixtures'

// A delete that waits behind the undo bar and then fails: said once in the toast area, and the item is back.
// The clock is Playwright's, so the 6 seconds are skipped rather than waited for.
const WAIT = 'Un instant, puis réessaie.'
const OURS = 'Ça n’a pas marché. Réessaie.'

async function open(page: Page, path: string, over: { encounter?: Record<string, unknown>; invitations?: unknown[]; photos?: boolean } = {}) {
  const server = { answer: 'ok' as 'ok' | 'refuse' | 'offline', gone: false, writes: [] as string[], crashes: [] as string[] }
  page.on('pageerror', (e) => server.crashes.push(e.message)) // an unhandled rejection lands here
  await page.clock.install()
  await page.route('**/api/**', (r) => {
    const req = r.request()
    const url = new URL(req.url())
    const at = url.pathname.replace('/api/', '')
    if (at.startsWith('cover/')) return r.fulfill({ body: PNG, contentType: 'image/png' })
    if (req.method() !== 'GET') {
      server.writes.push(`${req.method()} ${at}`)
      if (req.method() === 'POST' && at === 'encounters') return r.fulfill({ status: 201, json: { id: 'e1', ids: ['e1'] } })
      if (server.answer === 'offline') return r.abort('internetdisconnected')
      if (server.answer === 'refuse') return r.fulfill({ status: 500, json: { error: WAIT } })
      server.gone = true
      return r.fulfill({ json: { ok: true } })
    }
    const e = enc(over.encounter)
    const reads: Record<string, unknown> = {
      health: { ok: true, mail: true, photos: !!over.photos, invite: false },
      'auth/me': { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'Les Jeanson', tz: 'America/Toronto' }, mail: true, demo: false },
      children: { children: [child] },
      families: { families: [fam('f1', 'Léa', 'Julie', { email: 'j@example.com' })] },
      groups: { groups: [] },
      'shared-circles': { circles: [] },
      calendar: { items: [], birthdays: [], today: '2030-01-01' },
      circle: { children: [], book: [] },
      windows: { windows: [] },
      encounters: url.searchParams.get('id')
        ? { encounter: e, invitations: over.invitations ?? [], messages: [], relais: [], souvenirs: [], changes: [], bring: [], slots: [] }
        : { encounters: server.gone ? [] : [e], invitations: [] },
    }
    return r.fulfill({ json: reads[at] ?? {} })
  })
  await page.goto(path)
  return server
}
const toast = (page: Page) => page.locator('.toast')
const card = (page: Page) => page.getByRole('link', { name: /Au parc/ })
const skipUndo = (page: Page) => page.clock.fastForward(6100)

// From the list, so it is in the cache, then the rencontre and « Supprimer ».
async function deleteFromList(page: Page) {
  await card(page).click()
  await page.getByText('Plus d’options', { exact: true }).click()
  await page.getByRole('button', { name: 'Supprimer', exact: true }).click()
  await expect(page).toHaveURL(/\/rencontres$/)
  await expect(toast(page)).toContainText('Rencontre supprimée.')
  await expect(card(page)).toHaveCount(0)
}
// One bar, with nothing to undo, inside the polite live region and not an alert of its own.
async function onlyFailure(page: Page, words: string) {
  await expect(toast(page)).toHaveText([words])
  await expect(toast(page).getByRole('button')).toHaveCount(0)
  await expect(page.locator('.toasts[role=status]')).toContainText(words)
  await expect(page.getByRole('alert')).toHaveCount(0)
}

test('a rencontre whose delete is refused is back in the list, with the server’s sentence, long enough to read', async ({ page }) => {
  const server = await open(page, '/rencontres')
  server.answer = 'refuse'
  await deleteFromList(page)
  await skipUndo(page)
  await onlyFailure(page, WAIT)
  await expect(card(page)).toHaveCount(1)
  await page.clock.fastForward(5000)
  await expect(toast(page)).toHaveCount(1)
  await page.clock.fastForward(4000)
  await expect(toast(page)).toHaveCount(0)
  expect(server.writes).toEqual(['DELETE encounters'])
  expect(server.crashes).toEqual([])
})

test('a withdrawn invitation whose delete never arrives is back, with our own sentence', async ({ page }) => {
  const server = await open(page, '/rencontres/e1', { invitations: [inv('i1', 'f1', 'Léa', 'Julie', null)] })
  server.answer = 'offline'
  const row = page.locator('details.linkrow', { hasText: 'Léa' })
  await row.locator('summary').first().click()
  await row.getByText('Plus d’options', { exact: true }).click()
  await row.getByRole('button', { name: 'Retirer l’invitation' }).click()
  await expect(row).toHaveCount(0)
  await skipUndo(page)
  await onlyFailure(page, OURS)
  await expect(row).toBeVisible()
  expect(server.writes).toEqual(['DELETE invitations'])
  expect(server.crashes).toEqual([])
})

test('a cover picture whose removal is refused can be removed again', async ({ page }) => {
  const server = await open(page, '/rencontres/e1', { encounter: { cover: 'cv1' }, photos: true })
  server.answer = 'refuse'
  await page.getByText('Plus d’options', { exact: true }).click()
  const remove = page.locator('.coverbox .btn--danger')
  await remove.click()
  await expect(remove).toHaveCount(0)
  await skipUndo(page)
  await onlyFailure(page, WAIT)
  await expect(remove).toBeVisible()
  expect(server.crashes).toEqual([])
})

test('a delete that goes through says nothing more, and « Annuler » sends none', async ({ page }) => {
  const server = await open(page, '/rencontres')
  await deleteFromList(page)
  await toast(page).getByRole('button', { name: 'Annuler' }).click()
  await expect(card(page)).toHaveCount(1)
  await skipUndo(page)
  expect(server.writes).toEqual([])

  await deleteFromList(page)
  await skipUndo(page)
  await expect.poll(() => server.writes).toEqual(['DELETE encounters'])
  await expect(toast(page)).toHaveCount(0)
  await expect(card(page)).toHaveCount(0)
  expect(server.crashes).toEqual([])
})

test('links that could not leave by themselves are reported once, on the page', async ({ page }) => {
  const server = await open(page, '/rencontres/nouvelle', { invitations: [inv('i1', 'f1', 'Léa', 'Julie', null, { email: 'j@example.com' })] })
  server.answer = 'refuse'
  await page.getByRole('checkbox', { name: /Léa/ }).check()
  await page.getByRole('button', { name: 'Inviter', exact: true }).click()
  await expect(toast(page)).toContainText('Les liens partent à 1 famille')
  await skipUndo(page)
  await expect(page.getByRole('alert')).toHaveCount(1)
  await expect(page.getByRole('alert')).toContainText(WAIT)
  await expect(toast(page)).toHaveCount(0)
  expect(server.crashes).toEqual([])
})

test('leaving the page sends the waiting delete at once, and its failure stays quiet', async ({ page }) => {
  const server = await open(page, '/rencontres')
  server.answer = 'refuse'
  await deleteFromList(page)
  await page.evaluate(() => dispatchEvent(new Event('pagehide')))
  await expect.poll(() => server.writes).toEqual(['DELETE encounters'])
  await expect(card(page)).toHaveCount(1)
  await expect(page.getByText(WAIT)).toHaveCount(0)
  expect(server.crashes).toEqual([])
})
