import { expect, test, type Locator, type Page } from '@playwright/test'
import { enc, fam, inv, now } from './fixtures'

// The host's rencontre page: a refused action says so once, beside the control that failed, and nothing typed is lost.
// (The invitation's side of the same rule is in reply.spec.ts, the host's board in faces-board.spec.ts.)
const WAIT = 'Un instant, puis réessaie.'
type Write = { method: string; path: string; body: Record<string, unknown> }

// `refuse` names the writes to turn down (« POST bring »); everything else is accepted.
async function open(page: Page, over: { encounter?: Record<string, unknown>; invitations?: unknown[]; slots?: unknown[]; families?: unknown[] } = {}) {
  const server = { refuse: new Set<string>(), offline: false, writes: [] as Write[], crashes: [] as string[], of: (what: string) => server.writes.filter((w) => `${w.method} ${w.path}` === what).map((w) => w.body) }
  page.on('pageerror', (e) => server.crashes.push(e.message)) // an unhandled rejection lands here
  await page.route('**/api/**', (r) => {
    const req = r.request()
    const path = new URL(req.url()).pathname.replace('/api/', '')
    if (req.method() !== 'GET') {
      server.writes.push({ method: req.method(), path, body: req.postDataJSON() as Record<string, unknown> })
      if (server.offline) return r.abort('internetdisconnected')
      if (server.refuse.has(`${req.method()} ${path}`)) return r.fulfill({ status: 429, json: { error: WAIT } })
      return r.fulfill({ json: { ok: true, notified: 1, sent: 1 } })
    }
    const reads: Record<string, unknown> = {
      health: { ok: true, mail: true, photos: false, invite: false },
      'auth/me': { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'Les Jeanson', tz: 'America/Toronto' }, mail: true, demo: false },
      families: { families: over.families ?? [] },
      'shared-circles': { circles: [] },
      encounters: { encounter: enc(over.encounter), invitations: over.invitations ?? [], messages: [], relais: [], souvenirs: [], changes: [], bring: [], slots: over.slots ?? [], encounters: [] },
    }
    return r.fulfill({ json: reads[path] ?? {} })
  })
  await page.goto('/rencontres/e1')
  await expect(page.getByRole('heading', { name: 'Au parc', level: 1 })).toBeVisible()
  return server
}
// One red notice on the whole page (the closed folds included), and it is the visible one in this box.
async function onlyAlertIn(page: Page, box: Locator, words = WAIT) {
  await expect(box.getByRole('alert')).toHaveText(words)
  await expect(box.getByRole('alert')).toBeInViewport()
  await expect(page.locator('.notice--err')).toHaveCount(1)
}
const withMail = (id: string, kid: string, over: Record<string, unknown> = {}) => inv(id, `f-${id}`, kid, 'Julie', null, { email: `${id}@example.com`, ...over })
const row = (page: Page, kid: string) => page.locator('details.linkrow', { hasText: kid })
const plus = (page: Page) => page.locator('summary', { hasText: /^Plus : / })

test('a refused bring item says so by the form and stays typed; a retry that works empties it', async ({ page }) => {
  const server = await open(page)
  server.refuse.add('POST bring')
  await plus(page).click()
  const fold = page.locator('details.fold details.fold', { hasText: 'À apporter' }).first()
  await fold.locator('summary').click()
  const item = fold.locator('input[name=label]')
  await item.fill('des fruits')
  await fold.getByRole('button', { name: 'Ajouter' }).click()
  await onlyAlertIn(page, fold)
  await expect(item).toHaveValue('des fruits')
  server.refuse.clear()
  await fold.getByRole('button', { name: 'Ajouter' }).click()
  await expect(item).toHaveValue('')
  await expect(page.locator('.notice--err')).toHaveCount(0)
  expect(server.of('POST bring').map((b) => b.label)).toEqual(['des fruits', 'des fruits'])
})

test('what is typed while a bring item is on its way stays, and a refusal reopens the fold closed meanwhile', async ({ page }) => {
  await open(page)
  let answer = (_status: number) => {}
  await page.route('**/api/bring', async (r) => {
    const status = await new Promise<number>((ok) => { answer = ok })
    return r.fulfill({ status, json: status === 200 ? { id: 'b1' } : { error: WAIT } })
  })
  await plus(page).click()
  const fold = page.locator('details.fold details.fold', { hasText: 'À apporter' }).first()
  await fold.locator('summary').click()
  const item = fold.locator('input[name=label]')
  const add = fold.getByRole('button', { name: 'Ajouter' })
  await item.fill('des fruits')
  await add.click()
  await expect(add).toBeDisabled()
  await item.fill('des fruits, un ballon')
  answer(200)
  await expect(add).toBeEnabled()
  await expect(item).toHaveValue('des fruits, un ballon')
  await add.click()
  await expect(add).toBeDisabled()
  await fold.locator('summary').click()
  await plus(page).click()
  await expect(item).toBeHidden()
  answer(429)
  await onlyAlertIn(page, fold)
  await expect(item).toHaveValue('des fruits, un ballon')
})

test('a refused cancellation reason says so in its form and stays typed, and no email goes out without it', async ({ page }) => {
  const server = await open(page, { encounter: { status: 'cancelled' }, invitations: [withMail('i1', 'Léa')] })
  server.refuse.add('POST messages')
  const form = page.locator('form', { hasText: 'Dis-leur pourquoi' })
  const why = form.locator('input[name=why]')
  await why.fill('La pluie')
  await form.getByRole('checkbox').check()
  await form.getByRole('button', { name: 'Publier' }).click()
  await onlyAlertIn(page, form)
  await expect(why).toHaveValue('La pluie')
  await expect(form.getByRole('checkbox')).toBeChecked()
  expect(server.of('PATCH encounters')).toEqual([])
  server.refuse.clear()
  await form.getByRole('button', { name: 'Publier' }).click()
  await expect(why).toHaveValue('')
  await expect(page.locator('.notice--err')).toHaveCount(0)
  expect(server.of('POST messages')).toHaveLength(2)
  expect(server.of('PATCH encounters')).toEqual([{ id: 'e1', announce: true, reason: 'La pluie' }])
})

test('a reason posted whose email is refused stays typed, and trying again sends the email without posting twice', async ({ page }) => {
  const server = await open(page, { encounter: { status: 'cancelled' }, invitations: [withMail('i1', 'Léa')] })
  server.refuse.add('PATCH encounters')
  const form = page.locator('form', { hasText: 'Dis-leur pourquoi' })
  const why = form.locator('input[name=why]')
  await why.fill('Un rhume')
  await form.getByRole('checkbox').check()
  await form.getByRole('button', { name: 'Publier' }).click()
  await onlyAlertIn(page, form)
  await expect(why).toHaveValue('Un rhume')
  server.refuse.clear()
  await form.getByRole('button', { name: 'Publier' }).click()
  await expect(why).toHaveValue('')
  await expect(page.locator('.notice--err')).toHaveCount(0)
  expect(server.of('PATCH encounters')).toHaveLength(2)
  expect(server.of('POST messages')).toEqual([{ encounterId: 'e1', text: 'Annulée : Un rhume' }])
  // all of it went through: the same words asked for again are a new message
  await why.fill('Un rhume')
  await form.getByRole('button', { name: 'Publier' }).click()
  await expect.poll(() => server.of('POST messages').length).toBe(2)
})

test('a refused send says so in that family’s row, then each other control of the row beside itself', async ({ page }) => {
  const server = await open(page, { encounter: { kind: 'home' }, invitations: [withMail('i1', 'Léa'), withMail('i2', 'Max')] })
  for (const w of ['POST invitations', 'PATCH invitations', 'POST relais']) server.refuse.add(w)
  await row(page, 'Léa').locator('summary').first().click()
  const max = row(page, 'Max')
  await max.locator('summary').first().click()
  await max.getByRole('button', { name: 'Envoyer par courriel' }).click()
  await onlyAlertIn(page, max)
  await max.locator('details.more > summary').click()
  const part = (name: string) => max.locator('details.more > .stack > div', { has: page.getByRole('group', { name }) })
  await part('Noter sa réponse').getByRole('button', { name: 'Oui' }).click()
  await onlyAlertIn(page, part('Noter sa réponse'))
  await part('Qui est invité').getByRole('button', { name: /Max/ }).click()
  await onlyAlertIn(page, part('Qui est invité'))
  await max.getByRole('button', { name: 'Changer les deux mots' }).click()
  await onlyAlertIn(page, max.locator('details.more > .stack > div', { hasText: 'tok-i2' }).last())
  await max.getByRole('button', { name: 'Fiche de relais' }).click()
  await max.locator('input[name=nap]').fill('Dodo de 13 h à 14 h')
  await max.locator('form button.btn--primary').click()
  await expect.poll(() => server.of('POST relais').length).toBe(1)
  await onlyAlertIn(page, max)
  await expect(max.locator('input[name=nap]')).toHaveValue('Dodo de 13 h à 14 h')
})

test('refused send-all, added family and time choice each show in their own card, one at a time', async ({ page }) => {
  const server = await open(page, {
    invitations: [withMail('i1', 'Léa'), withMail('i2', 'Max')],
    families: [fam('f9', 'Zoé', 'Anne')],
    slots: [{ id: 's1', starts_at: now + 86_400, yes: 1 }, { id: 's2', starts_at: now + 2 * 86_400, yes: 0 }],
  })
  for (const w of ['POST invitations', 'PATCH encounters', 'DELETE slots']) server.refuse.add(w)
  const links = page.locator('.card', { has: page.getByRole('heading', { name: 'Les invitations' }) })
  await links.getByRole('button', { name: /^Envoyer/ }).first().click()
  await onlyAlertIn(page, links, `Le courriel n’est pas parti pour les familles de ces enfants : Léa, Max. ${WAIT}`)
  await links.getByRole('button', { name: 'Inviter une autre famille' }).click()
  await links.getByRole('button', { name: 'Zoé · Anne' }).click()
  await expect.poll(() => server.of('PATCH encounters').length).toBe(1)
  await onlyAlertIn(page, links)
  const times = page.locator('section.card', { has: page.locator('.linkrow') })
  await times.locator('.btn--primary').first().click()
  await onlyAlertIn(page, times)
  await times.locator('.btn--danger').first().click()
  await expect.poll(() => server.of('DELETE slots').length).toBe(1)
  await onlyAlertIn(page, times)
})

test('refused bottom actions say so beside themselves; a refused postponement keeps its reason', async ({ page }) => {
  const server = await open(page)
  server.refuse.add('PATCH encounters')
  const end = page.locator('.endactions')
  await end.getByRole('button', { name: 'Confirmer la rencontre' }).click()
  await onlyAlertIn(page, end)
  await end.locator('details.more > summary').click()
  await end.getByRole('button', { name: 'Annuler la rencontre' }).click()
  await onlyAlertIn(page, end.locator('details.more'))
  await expect(page.locator('.toast')).toHaveCount(0) // « Rencontre annulée. » would be false
  await end.getByRole('button', { name: 'Reporter' }).click()
  const why = page.locator('input[name=why]')
  await why.fill('Trop froid')
  await page.locator('form', { has: why }).getByRole('button', { name: 'Reporter' }).click()
  await expect.poll(() => server.of('PATCH encounters').length).toBe(3)
  await onlyAlertIn(page, page.locator('main'))
  await expect(end.getByRole('alert')).toHaveCount(0)
  await expect(why).toHaveValue('Trop froid')
  expect(server.crashes).toEqual([])
})

test('a refused thank-you stays in its form, and with no network the sentence is ours', async ({ page }) => {
  const server = await open(page, { encounter: { starts_at: now - 3600 }, invitations: [withMail('i1', 'Léa', { reply: 'yes' })] })
  server.offline = true
  const form = page.locator('form', { hasText: 'Dire merci' })
  await form.locator('textarea').fill('Merci, c’était doux')
  await form.getByRole('button', { name: 'Envoyer le merci' }).click()
  await onlyAlertIn(page, form, 'Ça n’a pas marché. Réessaie.')
  await expect(form.locator('textarea')).toHaveValue('Merci, c’était doux')
})
