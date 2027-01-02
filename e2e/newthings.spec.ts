import { expect, test, type Page } from '@playwright/test'
import { child, fam, soon } from './fixtures'

// The 2026-10-29 batch, in the browser, API stubbed: the credit line, nap-aware slots, the friend import, the unsubscribe page,
// the install offer, the bot check. (The Worker side of each is held by its own unit test on a real database.)
type Reply = { status?: number; json: unknown }
type Handler = (body: Record<string, unknown> | null, url: URL) => Reply | undefined
interface Stub {
  calls: { method: string; path: string; body: Record<string, unknown> | null }[]
}

async function host(page: Page, handlers: Record<string, Handler> = {}, signedIn = true): Promise<Stub> {
  const stub: Stub = { calls: [] }
  await page.route('**/api/**', async (r) => {
    const req = r.request()
    const url = new URL(req.url())
    const path = url.pathname.replace('/api/', '')
    const body = req.postData() && (req.headers()['content-type'] ?? '').includes('json') ? (req.postDataJSON() as Record<string, unknown>) : null
    stub.calls.push({ method: req.method(), path, body })
    const custom = handlers[`${req.method()} ${path}`]?.(body, url)
    if (custom) return r.fulfill({ status: custom.status ?? 200, json: custom.json })
    const defaults: Record<string, unknown> = {
      health: { ok: true, mail: false, photos: false, invite: false },
      'auth/me': signedIn ? { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'Les Jeanson', tz: 'America/Toronto' }, mail: false, demo: false } : { signedIn: false },
      children: { children: [child] },
      families: { families: [] },
      groups: { groups: [] },
      encounters: { encounters: [], invitations: [] },
      calendar: { items: [], birthdays: [], today: '2030-01-01' },
      circle: { children: [], book: [] },
      'home-card': { card: null },
      windows: { windows: [] },
    }
    return r.fulfill({ json: defaults[path] ?? {} })
  })
  return stub
}

test('marc.portal is credited with a plain link on the front page and on the account page, and nowhere else', async ({ page }) => {
  await host(page, {}, false)
  await page.goto('/')
  await expect(page.locator('.credit').getByRole('link', { name: 'marc.portal', exact: true })).toHaveAttribute('href', 'https://marcportal.com')
  await expect(page.locator('.credit')).toContainText('Bâti par')
  await page.unroute('**/api/**')
  await host(page)
  await page.goto('/compte')
  await expect(page.locator('h1').first()).toBeVisible()
  await expect(page.locator('.credit').getByRole('link', { name: 'marc.portal', exact: true })).toHaveAttribute('href', 'https://marcportal.com')
  // a signature, not a banner under every screen
  for (const path of ['/rencontres', '/amis', '/enfants', '/rencontres/nouvelle']) {
    await page.goto(path)
    await expect(page.locator('h1').first()).toBeVisible()
    await expect(page.locator('.credit'), path).toHaveCount(0)
  }
  await page.unroute('**/api/**')
  await host(page, {}, false)
  await page.goto('/confidentialite')
  await expect(page.locator('h1').first()).toBeVisible()
  await expect(page.locator('.credit')).toHaveCount(0)
})

test('the slots clear the nap of every family picked, not only the host’s child', async ({ page }) => {
  await host(page, {
    'GET children': () => ({ json: { children: [{ ...child, nap_start: '13:00', nap_end: '14:30' }] } }),
    'GET families': () => ({ json: { families: [fam('f1', 'Léa', 'Julie', { nap_start: '12:00', nap_end: '15:00' })] } }),
  })
  await page.goto('/rencontres/nouvelle')
  await expect(page.getByRole('button', { name: 'Avant la sieste, 11 h' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Après la sieste, 14 h 30' })).toBeVisible()
  await page.getByRole('checkbox', { name: /Léa/ }).check()
  await expect(page.getByRole('button', { name: 'Avant la sieste, 10 h' })).toBeVisible()
  await page.getByRole('button', { name: 'Après la sieste, 15 h' }).click()
  await expect(page.getByLabel('Heure', { exact: true })).toHaveValue('15:00')
})

test('a friend’s nap is saved from the friends form', async ({ page }) => {
  const stub = await host(page, { 'POST families': () => ({ status: 201, json: { id: 'f9' } }) })
  await page.goto('/amis')
  await page.getByRole('button', { name: 'Nouvelle famille' }).click()
  await page.getByLabel('Prénom de l’ami').fill('Léa')
  await page.getByLabel('Prénom du parent').fill('Julie')
  await page.locator('input[name=napStart]').fill('12:30')
  await page.locator('input[name=napEnd]').fill('14:00')
  await page.getByRole('button', { name: 'Enregistrer' }).click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'POST' && c.path === 'families')?.body).toMatchObject({ napStart: '12:30', napEnd: '14:00' })
})

test('import a list: says what it understood, adds the good ones, and keeps the line to fix', async ({ page }) => {
  const stub = await host(page, { 'POST families': (b) => ({ status: 201, json: { added: (b?.import as unknown[]).length, skipped: 0 } }) })
  await page.goto('/amis')
  await page.getByRole('button', { name: 'Nouvelle famille' }).click()
  await page.getByRole('tab', { name: 'Importer une liste' }).click()
  const box = page.getByLabel('Importer une liste de familles')
  await box.fill('Julie, Léa, julie@example.com\nPaul\nSonia; Zoé')
  await expect(page.getByText('2 familles prêtes à ajouter.')).toBeVisible()
  await expect(page.getByText(/Ligne 2 : « Paul » il manque le prénom de l’enfant\./)).toBeVisible()
  await page.getByRole('button', { name: 'Ajouter ces familles' }).click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'POST' && c.path === 'families')?.body).toEqual({
    import: [
      { parentName: 'Julie', childFirstName: 'Léa', email: 'julie@example.com' },
      { parentName: 'Sonia', childFirstName: 'Zoé', email: null },
    ],
  })
  await expect(page.getByText('2 ajoutées.')).toBeVisible()
  // Only the line to fix is left, numbered as it now stands in the box.
  await expect(box).toHaveValue('Paul')
  await expect(page.getByText(/Ligne 1 : « Paul » il manque le prénom de l’enfant\./)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Ajouter ces familles' })).toBeDisabled()
  await box.fill('Paul, Max')
  await expect(page.getByText('2 ajoutées.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Ajouter ces familles' }).click()
  await expect(page.getByText('1 ajoutée.')).toBeVisible()
  await expect(box).toHaveValue('')
  const sent = stub.calls.filter((c) => c.method === 'POST' && c.path === 'families')
  expect(sent).toHaveLength(2)
  expect(sent[1].body).toEqual({ import: [{ parentName: 'Paul', childFirstName: 'Max', email: null }] })
})

const REFUSED = 'Tu as atteint la limite pour aujourd’hui.'
for (const w of [
  { fails: 'refused by the server', says: REFUSED },
  { fails: 'lost on the way', says: 'Ça n’a pas marché. Réessaie.' },
  { fails: 'sent offline', says: 'Ça n’a pas marché. Réessaie.' },
]) {
  test(`import a list, ${w.fails}: said by the button at 320 px, the whole list stays, and trying again sends once`, async ({ page, context }) => {
    await page.setViewportSize({ width: 320, height: 480 })
    await host(page)
    let failing = true
    let sent = 0
    let answer = () => {}
    const wait = new Promise<void>((ok) => { answer = ok })
    await page.route('**/api/families', async (r) => {
      if (r.request().method() !== 'POST') return r.fallback()
      sent++
      if (failing) return w.says === REFUSED ? r.fulfill({ status: 400, json: { error: REFUSED } }) : r.abort('internetdisconnected')
      await wait
      return r.fulfill({ status: 201, json: { added: 2, skipped: 0 } })
    })
    await page.goto('/amis?importer=1')
    const box = page.getByLabel('Importer une liste de familles')
    const go = page.getByRole('button', { name: 'Ajouter ces familles' })
    const alert = page.locator('[role=alert]')
    const list = 'Julie, Léa, julie@example.com\nPaul\nSonia; Zoé'
    await box.fill(list)
    if (w.fails === 'sent offline') await context.setOffline(true)
    await go.click()
    await expect(alert).toHaveText(w.says)
    await expect(alert).toBeInViewport({ ratio: 1 })
    await expect(go).toBeInViewport({ ratio: 1 })
    await expect(box).toHaveValue(list)
    await expect(go).toBeEnabled()
    failing = false
    if (w.fails === 'sent offline') {
      await context.setOffline(false)
      await page.waitForTimeout(500) // the network is back: nothing may leave by itself
    }
    expect(sent).toBe(1)

    await go.dblclick()
    await expect(go).toBeDisabled()
    await expect(alert).toHaveCount(0) // the old words leave with the new attempt
    await expect(box).not.toBeEditable() // nothing typed now could be lost by the answer
    answer()
    await expect(page.getByText('2 ajoutées.')).toBeVisible()
    await expect(box).toHaveValue('Paul')
    expect(sent).toBe(2)
  })
}

test('import a list: a refusal that comes after it was closed is still said, on the page', async ({ page }) => {
  await host(page)
  let answer = () => {}
  const wait = new Promise<void>((ok) => { answer = ok })
  await page.route('**/api/families', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    await wait
    return r.fulfill({ status: 400, json: { error: REFUSED } })
  })
  await page.goto('/amis?importer=1')
  await page.getByLabel('Importer une liste de familles').fill('Paul, Max')
  await page.getByRole('button', { name: 'Ajouter ces familles' }).click()
  await page.getByRole('button', { name: 'Annuler' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  answer()
  await expect(page.getByRole('alert')).toHaveText(REFUSED)
})

test('the first-steps card offers the import, which opens straight on the importer', async ({ page }) => {
  await host(page)
  await page.goto('/rencontres')
  await page.getByRole('link', { name: 'Importer une liste' }).click()
  await expect(page).toHaveURL(/\/amis\?importer=1$/)
  await expect(page.getByLabel('Importer une liste de familles')).toBeVisible()
})

test('the unsubscribe page asks once, says it is done, and lets the person take it back', async ({ page }) => {
  let stopped = false
  const stub = await host(
    page,
    {
      'GET r/h7kq-3wpm/stop-mail': () => ({ json: { stopped } }),
      'POST r/h7kq-3wpm/stop-mail': (b) => ((stopped = b?.stop !== false), { json: { stopped } }),
    },
    false,
  )
  await page.goto('/stop/h7kq-3wpm')
  await expect(page.getByRole('heading', { name: 'Courriels de Viens jouer' })).toBeVisible()
  await page.getByRole('button', { name: 'Ne plus recevoir de courriels' }).click()
  await expect(page.getByText('C’est fait : tu ne recevras plus de courriels de Viens jouer.')).toBeVisible()
  expect(stub.calls.find((c) => c.method === 'POST')?.body).toEqual({ stop: true })
  await page.getByRole('button', { name: 'Finalement, je veux les recevoir' }).click()
  await expect(page.getByRole('button', { name: 'Ne plus recevoir de courriels' })).toBeVisible()
  expect(stub.calls.filter((c) => c.method === 'POST').at(-1)?.body).toEqual({ stop: false })
})

test('a code that does not exist on the unsubscribe page says the link leads nowhere', async ({ page }) => {
  await host(page, { 'GET r/zzzz-9999/stop-mail': () => ({ status: 404, json: { error: 'x' } }) }, false)
  await page.goto('/stop/zzzz-9999')
  await expect(page.getByText(/Ce lien ne mène nulle part/)).toBeVisible()
})

test('the home-screen offer comes on the third day, once, and « Plus tard » is final', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('vj_visits')) localStorage.setItem('vj_visits', JSON.stringify({ n: 2, last: '2000-01-01' }))
  })
  await host(page)
  await page.goto('/rencontres')
  await expect(page.getByText(/Sur iPhone et iPad/)).toBeVisible()
  await page.getByRole('button', { name: 'Plus tard' }).click()
  await expect(page.getByText(/Sur iPhone et iPad/)).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Rencontres', level: 1 })).toBeVisible()
  await expect(page.getByText(/Sur iPhone et iPad/)).toHaveCount(0)
})

test('no home-screen offer on the first days', async ({ page }) => {
  await host(page)
  await page.goto('/rencontres')
  await expect(page.getByRole('heading', { name: 'Rencontres', level: 1 })).toBeVisible()
  await expect(page.getByText(/Sur iPhone et iPad/)).toHaveCount(0)
})

test('the bot check appears on signup and on forgot-password only when a site key is configured', async ({ page }) => {
  await page.route('https://challenges.cloudflare.com/**', (r) => r.abort())
  await host(page, { 'GET health': () => ({ json: { ok: true, mail: true, photos: false, invite: false, turnstile: '0xSITEKEY' } }) }, false)
  await page.goto('/')
  await expect(page.getByTestId('turnstile')).toHaveCount(0) // login tab: no widget
  await page.getByRole('tab', { name: 'Créer un compte' }).click()
  await expect(page.getByTestId('turnstile')).toHaveCount(1)
  await page.goto('/oubli')
  await expect(page.getByTestId('turnstile')).toHaveCount(1)
  await page.unroute('**/api/**')
  await host(page, {}, false)
  await page.goto('/oubli')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByTestId('turnstile')).toHaveCount(0)
})

for (const w of [
  { locale: 'fr-CA', login: 'J’ai déjà un compte', signup: 'Créer un compte', firstName: 'Ton prénom', send: 'Créer mon compte' },
  { locale: 'en-CA', login: 'I already have an account', signup: 'Create an account', firstName: 'Your first name', send: 'Create my account' },
]) {
  test.describe(`the front door in ${w.locale}`, () => {
    test.use({ locale: w.locale, viewport: { width: 320, height: 700 } })
    test('the tab that creates an account says so, opens the signup form, and both tabs fit at 320px @webkit', async ({ page }) => {
      await host(page, {}, false)
      await page.goto('/')
      const login = page.getByRole('tab', { name: w.login, exact: true })
      const signup = page.getByRole('tab', { name: w.signup, exact: true })
      await expect(login).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByLabel(w.firstName, { exact: true })).toHaveCount(0)
      await signup.click()
      await expect(page.getByLabel(w.firstName, { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: w.send, exact: true })).toBeVisible()
      for (const tab of [login, signup]) {
        const r = await tab.evaluate((el) => {
          const b = el.getBoundingClientRect()
          const row = el.parentElement!.getBoundingClientRect()
          return { inRow: b.left >= row.left - 0.5 && b.right <= row.right + 0.5, spill: el.scrollWidth - el.clientWidth }
        })
        expect(r.inRow).toBe(true)
        expect(r.spill).toBeLessThanOrEqual(0)
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    })
  })
}

test('the links go out by email by themselves, a few seconds later, with a way to undo; nothing is promised when nobody can be emailed', async ({ page }) => {
  const MAIL = { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'Les Jeanson', tz: 'America/Toronto' }, mail: true, demo: false }
  const stub = await host(page, {
    'GET auth/me': () => ({ json: MAIL }),
    'GET families': () => ({ json: { families: [fam('f1', 'Léa', 'Julie', { email: 'j@example.com' }), fam('f2', 'Max', 'Paul'), fam('f3', 'Zoé', 'Anne', { email: 'a@example.com', mail_stopped_at: 5 })] } }),
    'POST encounters': () => ({ status: 201, json: { id: 'e9', ids: ['e9'], sent: 1, skipped: 0 } }),
    'GET encounters': (_b, url) => (url.searchParams.get('id') ? { json: { encounter: { id: 'e9', child_id: 'c1', kind: 'park', title: 'Au parc', starts_at: Math.floor(Date.now() / 1000) + 86400, ends_at: null, place: null, address: null, map_url: null, note: null, status: 'proposed', details: {}, hereOpen: false }, invitations: [{ id: 'i1', friend_family_id: 'f1', token: 'ours-miel', reply: null, reply_note: null, reply_at: null, sent_at: null, parent_name: 'Julie', child_first_name: 'Léa', email: 'j@example.com', scope: 'family' }], messages: [], relais: [], souvenirs: [], changes: [], bring: [] } } : { json: { encounters: [], invitations: [] } }),
    'POST invitations': () => ({ json: { ok: true } }),
  })
  await page.goto('/rencontres/nouvelle')
  await page.getByRole('checkbox', { name: /Max/ }).check()
  await expect(page.getByText(/Aucune famille choisie n’a de courriel/)).toBeVisible() // Max has no address
  await page.getByRole('checkbox', { name: /Zoé/ }).check()
  await expect(page.getByText(/Aucune famille choisie n’a de courriel/)).toBeVisible() // Zoé asked to stop: not counted
  await page.getByRole('checkbox', { name: /Léa/ }).check()
  await expect(page.getByText(/Les liens partent par courriel à 1 famille/)).toBeVisible()
  await page.getByRole('button', { name: 'Inviter', exact: true }).click()
  expect(stub.calls.find((c) => c.method === 'POST' && c.path === 'encounters')!.body).not.toHaveProperty('sendNow')
  // on the host page the send waits a few seconds, and « Annuler » stops it
  await expect(page.locator('.toast', { hasText: 'Les liens partent à 1 famille' })).toBeVisible()
  await page.locator('.toast').getByRole('button', { name: 'Annuler' }).click()
  await page.waitForTimeout(6500)
  expect(stub.calls.filter((c) => c.method === 'POST' && c.path === 'invitations')).toHaveLength(0)
})

test('without an undo, the links are sent once the few seconds have passed', async ({ page }) => {
  const stub = await host(page, {
    'GET auth/me': () => ({ json: { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: true, demo: false } }),
    'GET families': () => ({ json: { families: [fam('f1', 'Léa', 'Julie', { email: 'j@example.com' })] } }),
    'POST encounters': () => ({ status: 201, json: { id: 'e9', ids: ['e9'] } }),
    'GET encounters': (_b, url) => (url.searchParams.get('id') ? { json: { encounter: { id: 'e9', child_id: 'c1', kind: 'park', title: 'Au parc', starts_at: Math.floor(Date.now() / 1000) + 86400, ends_at: null, place: null, address: null, map_url: null, note: null, status: 'proposed', details: {}, hereOpen: false }, invitations: [{ id: 'i1', friend_family_id: 'f1', token: 'ours-miel', reply: null, reply_note: null, reply_at: null, sent_at: null, parent_name: 'Julie', child_first_name: 'Léa', email: 'j@example.com', scope: 'family' }], messages: [], relais: [], souvenirs: [], changes: [], bring: [] } } : { json: { encounters: [], invitations: [] } }),
    'POST invitations': () => ({ json: { ok: true } }),
  })
  await page.goto('/rencontres/nouvelle')
  await page.getByRole('checkbox', { name: /Léa/ }).check()
  await page.getByRole('button', { name: 'Inviter', exact: true }).click()
  await expect.poll(() => stub.calls.filter((c) => c.method === 'POST' && c.path === 'invitations').length, { timeout: 12_000 }).toBe(1)
  expect(stub.calls.find((c) => c.method === 'POST' && c.path === 'invitations')!.body).toMatchObject({ id: 'i1' })
})

// ---- notifications --------------------------------------------------------------------------------------------------

test('the bell in the header lists what happened, opens it and marks it read, or marks everything read, and keeps what was read', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000)
  let list: { id: string; kind: string; title: string; body: string | null; url: string | null; created_at: number; read_at: number | null }[] = [
    { id: 'n1', kind: 'invited', title: 'Marc t’invite', body: 'Au parc, samedi', url: '/lune-miel', created_at: now - 60, read_at: null },
    { id: 'n2', kind: 'answered', title: 'Léa : oui', body: 'Julie · Au parc', url: '/rencontres/e1#i1', created_at: now - 120, read_at: null },
    { id: 'n0', kind: 'reminder', title: 'Demain, le parc', body: null, url: null, created_at: now - 90_000, read_at: now - 80_000 },
  ]
  const stub = await host(page, {
    'GET notifications': () => ({ json: { notifications: list } }),
    'POST notifications': (b) => ((list = list.map((n) => (b?.readAll || n.id === b?.id ? { ...n, read_at: n.read_at ?? now } : n))), { json: { ok: true } }),
  })
  await page.goto('/rencontres')
  const bell = page.getByRole('button', { name: /Notifications · du nouveau/ })
  await bell.click()
  const panel = page.getByRole('region', { name: 'Notifications' })
  await expect(panel).toContainText('Marc t’invite')
  await expect(panel).toContainText('Au parc, samedi')
  await expect(panel.getByRole('link', { name: /Marc t’invite/ })).toHaveAttribute('href', '/lune-miel')
  await expect(panel).toContainText('Déjà lu')
  await expect(panel).toContainText('Demain, le parc')
  await panel.getByRole('link', { name: /Léa : oui/ }).click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'POST' && c.path === 'notifications')?.body).toEqual({ id: 'n2' })
  await page.goto('/rencontres')
  await page.getByRole('button', { name: /Notifications/ }).click()
  await page.getByRole('region', { name: 'Notifications' }).getByRole('button', { name: 'Tout marquer comme lu' }).click()
  await expect.poll(() => stub.calls.filter((c) => c.method === 'POST' && c.path === 'notifications').at(-1)?.body).toEqual({ readAll: true })
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('Marc t’invite')
})

test('a tap on « on se voit ! » in the bell opens that window on Rencontres, with the fresh answer, and it can be closed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  const win = (id: string, kid: string, reply: string | null) => ({ id: `w-${id}`, child_id: 'c1', starts_at: soon, ends_at: soon + 7200, note: null, targets: [{ id, token: `lune-${id}`, reply, reply_note: null, parent_name: 'Julie', child_first_name: kid, emailable: 0 }] })
  let reply: string | null = null
  await host(page, {
    'GET notifications': () => ({ json: { notifications: [{ id: 'n1', kind: 'answered', title: 'Léa : on se voit !', body: 'Julie · samedi', url: '/rencontres#t1', created_at: soon - 2 * 86_400, read_at: null }] } }),
    'GET calendar': () => ({ json: { items: ['t1', 't2'].map((id) => ({ at: soon, type: 'window', id: `w-${id}`, endsAt: soon + 7200, note: null })), birthdays: [], today: '2030-01-01' } }),
    'GET windows': () => ({ json: { windows: [win('t1', 'Léa', reply), win('t2', 'Max', null)] } }),
  })
  const row = (kid: string) => page.locator('details.friend', { hasText: kid })
  const tap = async () => {
    await page.getByRole('button', { name: /Notifications/ }).click()
    await page.getByRole('region', { name: 'Notifications' }).getByRole('link', { name: /Léa : on se voit !/ }).click()
  }
  // already on the list, which was read before the answer came
  await page.goto('/rencontres')
  await expect(row('Léa')).not.toHaveAttribute('open')
  reply = 'yes'
  await tap()
  await expect(page).toHaveURL(/\/rencontres#t1$/)
  await expect(row('Léa')).toHaveAttribute('open')
  await expect(row('Léa').locator('.chip--yes')).toHaveText('On se voit !')
  await expect(row('Max')).not.toHaveAttribute('open')
  await row('Léa').locator('summary').click()
  await expect(row('Léa')).not.toHaveAttribute('open')
  await tap() // the same notice again
  await expect(row('Léa')).toHaveAttribute('open')
  // from another page
  await page.goto('/amis')
  await tap()
  await expect(row('Léa')).toHaveAttribute('open')
  await expect(row('Léa').getByRole('button', { name: 'Copier le lien' })).toBeInViewport()
})

test('the bell has no dot and says so when there is nothing new', async ({ page }) => {
  await host(page, { 'GET notifications': () => ({ json: { notifications: [] } }) })
  await page.goto('/rencontres')
  await expect(page.getByRole('heading', { name: 'Rencontres', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: 'Notifications', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Notifications' })).toContainText('Rien de nouveau')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: 'Notifications' })).toHaveCount(0)
})

test('Compte, Notifications says in plain words what you are told and where, and sends a test', async ({ page }) => {
  const stub = await host(page, { 'GET health': () => ({ json: { ok: true, mail: false, photos: false, invite: false, push: 'BKEY' } }), 'POST push': () => ({ json: { ok: true } }) })
  await page.goto('/compte?tab=notifications')
  await expect(page.getByRole('heading', { name: 'Notifications', level: 2 })).toBeVisible()
  await page.getByText('Ce qu’on te dit').click()
  for (const line of ['une famille t’invite à une rencontre ou te propose une fenêtre ouverte', 'une rencontre où tu es invité change, est reportée ou annulée', 'une famille répond à ta rencontre ou à ta fenêtre ouverte', 'une rencontre approche (le rappel de la veille)']) await expect(page.getByText(line)).toBeVisible()
  await expect(page.getByText(/dans la cloche, en haut de la page, sans permission/)).toBeVisible()
  await expect(page.getByText(/Rien de lisible ne passe par Apple ou Google/)).toBeVisible()
  await page.getByRole('button', { name: 'M’envoyer une notification d’essai' }).click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'POST' && c.path === 'push')?.body).toEqual({ test: true })
  await expect(page.getByText(/Envoyée : regarde la cloche/)).toBeVisible()
})

test('Compte, Notifications: with phone push not switched on yet, it says so and the app list still works', async ({ page }) => {
  await host(page, { 'GET health': () => ({ json: { ok: true, mail: false, photos: false, invite: false, push: null } }) })
  await page.goto('/compte?tab=notifications')
  await page.getByText('Ce qu’on te dit').click()
  await expect(page.getByText('Pas encore branchées sur téléphone. Tout reste dans la cloche, en haut.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Activer sur cet appareil' })).toHaveCount(0)
})

test('the front page explains how it works, including that nothing is sent unless you decide', async ({ page }) => {
  await host(page, {}, false)
  await page.goto('/')
  // one line to open, not a wall of text under the form
  const how = page.locator('details.how')
  await expect(how.locator('summary')).toHaveText('Comment ça marche')
  await how.locator('summary').click()
  await expect(how.getByRole('listitem')).toHaveCount(4)
  await expect(how).toContainText('par courriel, par texto, ou avec une carte à imprimer. Rien n’est envoyé sans que tu le décides.')
  await expect(how).toContainText('Pas de compte, pas d’application à installer.')
  await expect(how).toContainText('reçoit les nouvelles dans l’appli, et sur son téléphone si elle le permet')
  // a stranger asked « is it free? I'd assume a catch »: the door says so, in the same words as index.html's no-JS block
  await expect(page.getByText('Gratuit, sans publicité. Aucune donnée vendue, aucun profil public.')).toBeVisible()
})

// ---- simple by default, deeper for the curious ------------------------------------------------------------------------

const DETAIL = (over: Record<string, unknown> = {}, invitations: unknown[] = [], messages: unknown[] = []) => ({
  encounter: { id: 'e1', child_id: 'c1', kind: 'park', title: 'Au parc', starts_at: Math.floor(Date.now() / 1000) + 86_400, ends_at: null, place: 'Parc', address: null, map_url: null, note: null, status: 'proposed', series_id: null, details: {}, hereOpen: false, ...over },
  invitations,
  messages,
  relais: [],
  souvenirs: [],
  changes: [],
})
const INV = (id: string, kid: string, reply: string | null, over: Record<string, unknown> = {}) => ({ id, friend_family_id: `f-${id}`, token: `tok-${id}`, reply, reply_note: null, reply_at: null, sent_at: null, parent_name: 'P', child_first_name: kid, email: null, allergies: null, adults: null, kids: null, scope: 'family', ...over })

test('the host card keeps the main thing in view and tucks the rest under « Plus d’options » (cancel, delete, picture)', async ({ page }) => {
  await host(page, { 'GET encounters': (_b, url) => (url.searchParams.get('id') ? { json: DETAIL({}, [INV('i1', 'Léa', 'yes')]) } : { json: { encounters: [], invitations: [] } }) })
  await page.goto('/rencontres/e1')
  await expect(page.getByRole('button', { name: 'Confirmer la rencontre' })).toBeVisible()
  for (const name of ['Annuler la rencontre', 'Supprimer', 'Reporter']) await expect(page.getByRole('button', { name, exact: true })).toBeHidden()
  await page.getByText('Plus d’options', { exact: true }).last().click()
  for (const name of ['Annuler la rencontre', 'Supprimer', 'Reporter']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
})

test('who is coming is one folded line, opened only by the curious', async ({ page }) => {
  await host(page, { 'GET encounters': (_b, url) => (url.searchParams.get('id') ? { json: DETAIL({}, [INV('i1', 'Léa', 'yes'), INV('i2', 'Max', null)]) } : { json: { encounters: [], invitations: [] } }) })
  await page.goto('/rencontres/e1')
  const roster = page.locator('details[aria-label="Qui vient"]')
  await expect(roster.locator('summary')).toBeVisible()
  await expect(roster).not.toHaveAttribute('open', '')
  await roster.locator('summary').click()
  await expect(roster).toContainText('Léa (P)')
})

test('with a single family left to nudge there is no second « Renvoyer » button', async ({ page }) => {
  await host(page, {
    'GET auth/me': () => ({ json: { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: true, demo: false } }),
    'GET encounters': (_b, url) => (url.searchParams.get('id') ? { json: DETAIL({}, [INV('i1', 'Max', null, { email: 'p@example.com', sent_at: 5 })]) } : { json: { encounters: [], invitations: [] } }),
  })
  await page.goto('/rencontres/e1')
  await page.locator('.linkrow.friend > summary').first().click()
  await expect(page.getByRole('button', { name: 'Renvoyer', exact: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^Renvoyer aux/ })).toHaveCount(0)
})

test('the board is one line until something is new, then it opens by itself', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000)
  const m = (id: string, ago: number, who = 'guest') => ({ id, author_kind: who, author_label: 'Julie', text: `mot ${id}`, created_at: now - ago, pinned: 0, mine: false, invitation_id: null })
  await page.addInitScript((seen) => localStorage.setItem('vj-board-h-e1', String(seen)), now - 3600)
  await host(page, { 'GET encounters': (_b, url) => (url.searchParams.get('id') ? { json: DETAIL({}, [INV('i1', 'Léa', 'yes')], [m('m1', 7200), m('m2', 60)]) } : { json: { encounters: [], invitations: [] } }) })
  await page.goto('/rencontres/e1')
  const board = page.locator('details.board')
  await expect(board).toHaveAttribute('open', '') // m2 came after the last visit
  await expect(board.locator('summary')).toContainText('1 nouveau')
  await expect(board).toContainText('mot m2')
})

test('the board stays closed when nothing is new', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000)
  await page.addInitScript((seen) => localStorage.setItem('vj-board-h-e1', String(seen)), now)
  await host(page, { 'GET encounters': (_b, url) => (url.searchParams.get('id') ? { json: DETAIL({}, [INV('i1', 'Léa', 'yes')], [{ id: 'm1', author_kind: 'guest', author_label: 'Julie', text: 'vieux mot', created_at: now - 7200, pinned: 0, mine: false, invitation_id: null }]) } : { json: { encounters: [], invitations: [] } }) })
  await page.goto('/rencontres/e1')
  await expect(page.locator('details.board')).not.toHaveAttribute('open', '')
  await expect(page.locator('details.board summary')).toContainText('Les messages (1)')
})

test('the list shows one calm line per rencontre: when, where, and the answers as counts', async ({ page }) => {
  const soon = Math.floor(Date.now() / 1000) + 86_400
  await host(page, {
    'GET encounters': () => ({
      json: {
        encounters: [{ id: 'e1', child_id: 'c1', kind: 'park', title: 'Au parc', starts_at: soon, ends_at: null, place: 'Parc Lafontaine', address: null, note: null, status: 'proposed', series_id: null }],
        invitations: ['yes', 'yes', 'maybe', null, null, null].map((r, n) => ({ encounter_id: 'e1', id: `i${n}`, reply: r, parent_name: 'P', child_first_name: `K${n}` })),
      },
    }),
  })
  await page.goto('/rencontres')
  const card = page.locator('a.card--tap', { hasText: 'Au parc' })
  await expect(card).toContainText('Oui 2')
  await expect(card).toContainText('Peut-être 1')
  await expect(card).toContainText('Pas de réponse 3')
  await expect(card).not.toContainText('K0 ·') // never one chip per family
})

test('the card box is straight (never tilted), and is drawn as a ticket with a dotted tear line between the two words', async ({ page }) => {
  await host(page, {}, false)
  await page.goto('/')
  const paper = page.locator('.cardcode__paper')
  await expect(paper).toBeVisible()
  await expect(paper).toHaveCSS('transform', 'none')
  await expect(page.locator('.cardcode__dot')).toHaveCSS('border-left-style', 'dotted')
  // still straight once both words are in (the « ready » state used to straighten it, now it never tilts at all)
  const inputs = paper.locator('input')
  await inputs.nth(0).fill('lune')
  await inputs.nth(1).fill('miel')
  await expect(paper).toHaveCSS('transform', 'none')
})

// ---- circles: « Ils t'ont invité », « Inviter dans mon cercle », and the page the code opens ---------------------------------

test('Amis lists the hosts who invited you and adds one in one tap (the same link as « Ajouter à mes amis »)', async ({ page }) => {
  let hosts = [
    { hostName: 'Marc', hostChild: 'Noé', title: 'Au parc', startsAt: Math.floor(Date.now() / 1000) + 86_400, token: 'banquet-liseron', kind: 'rencontre' },
    { hostName: 'Sonia', hostChild: 'Zoé', title: null, startsAt: null, token: 'mince-poche', kind: 'circle' },
  ]
  const stub = await host(page, {
    'GET invited-by': () => ({ json: { hosts } }),
    'POST link-invitation': (b) => ((hosts = hosts.filter((h) => h.token !== b?.code)), { json: { state: 'linked' } }),
  })
  await page.goto('/amis')
  const box = page.getByRole('region', { name: 'Ils t’ont invité' })
  await expect(box).toContainText('Marc')
  await expect(box).toContainText('Au parc')
  await expect(box).toContainText('Veut te garder dans son cercle')
  await box.getByRole('button', { name: 'Ajouter à mes amis' }).first().click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'POST' && c.path === 'link-invitation')?.body).toEqual({ code: 'banquet-liseron' })
  await expect(box).not.toContainText('Au parc')
})

test('with several children, adding a host asks which child first', async ({ page }) => {
  const stub = await host(page, {
    'GET children': () => ({ json: { children: [{ ...child, id: 'c1', first_name: 'Noé' }, { ...child, id: 'c2', first_name: 'Alice' }] } }),
    'GET invited-by': () => ({ json: { hosts: [{ hostName: 'Marc', hostChild: 'Noé', title: 'Au parc', startsAt: Math.floor(Date.now() / 1000) + 86_400, token: 'banquet-liseron', kind: 'rencontre' }] } }),
    'POST link-invitation': () => ({ json: { state: 'linked' } }),
  })
  await page.goto('/amis')
  const box = page.getByRole('region', { name: 'Ils t’ont invité' })
  await expect(box.getByRole('button', { name: 'Ajouter à mes amis' })).toBeDisabled()
  await box.getByLabel('Lequel de tes enfants est invité ?').selectOption('c2')
  await box.getByRole('button', { name: 'Ajouter à mes amis' }).click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'POST' && c.path === 'link-invitation')?.body).toEqual({ code: 'banquet-liseron', childId: 'c2' })
})

test('nobody invited you: no « Ils t’ont invité » section at all', async ({ page }) => {
  await host(page, { 'GET invited-by': () => ({ json: { hosts: [] } }) })
  await page.goto('/amis')
  await expect(page.getByRole('heading', { name: 'Proches', level: 1 })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Ils t’ont invité' })).toHaveCount(0)
})

test('« Inviter dans mon cercle »: a code with no rencontre, the two words for paper, a text or an email, and a way to withdraw it', async ({ page }) => {
  let invites: { id: string; familyId: string; token: string }[] = []
  const stub = await host(page, {
    'GET auth/me': () => ({ json: { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: true, demo: false } }),
    'GET families': () => ({ json: { families: [fam('f1', 'Léa', 'Julie', { email: 'j@example.com' }), fam('f2', 'Max', 'Paul', { linked_household_id: 'h9' })] } }),
    'GET circle-invite': () => ({ json: { invites } }),
    'POST circle-invite': (b) => {
      invites = [{ id: 'ci1', familyId: 'f1', token: 'banquet-liseron' }]
      return { json: { id: 'ci1', token: 'banquet-liseron', sent: b?.send === true } }
    },
    'DELETE circle-invite': () => ((invites = []), { json: { ok: true } }),
  })
  await page.goto('/amis')
  await page.locator('.friend > summary').first().click()
  // only a family that is not linked yet can be invited into the circle
  await expect(page.getByText('Inviter dans mon cercle', { exact: true })).toHaveCount(1)
  await page.getByText('Inviter dans mon cercle', { exact: true }).click()
  await expect(page.getByText(/Un code sans rencontre/)).toBeVisible()
  await page.getByRole('button', { name: 'Créer le code' }).click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'POST' && c.path === 'circle-invite')?.body).toEqual({ familyId: 'f1', send: false })
  await expect(page.locator('.paper', { hasText: 'banquet-liseron' })).toBeVisible()
  await expect(page.getByText(/Par courriel, par texto ou sur papier/)).toBeVisible()
  await page.getByRole('button', { name: 'Envoyer par courriel' }).last().click()
  await expect.poll(() => stub.calls.filter((c) => c.method === 'POST' && c.path === 'circle-invite').at(-1)?.body).toEqual({ familyId: 'f1', send: true })
  await expect(page.getByText('Courriel envoyé.')).toBeVisible()
  await page.getByRole('button', { name: 'Retirer le code' }).click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'DELETE' && c.path === 'circle-invite')?.body).toEqual({ id: 'ci1' })
})

test('a family with no email gets « Envoyer par texto » and the paper words, never the email button', async ({ page }) => {
  await host(page, {
    'GET auth/me': () => ({ json: { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: true, demo: false } }),
    'GET families': () => ({ json: { families: [fam('f1', 'Léa', 'Julie')] } }),
    'GET circle-invite': () => ({ json: { invites: [{ id: 'ci1', familyId: 'f1', token: 'banquet-liseron' }] } }),
  })
  await page.goto('/amis')
  await page.locator('.friend > summary').first().click()
  await page.getByText('Inviter dans mon cercle', { exact: true }).click()
  await expect(page.locator('.paper', { hasText: 'banquet-liseron' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Envoyer par texto' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Envoyer par courriel' })).toHaveCount(0)
  await expect(page.getByText(/Par texto ou sur papier/)).toBeVisible()
})

test('a refused withdraw or email of a one-to-one code is an alert by its buttons, never a success line; the retry clears it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  const cap = 'Limite de courriels du jour atteinte. Copie le lien.'
  let invites = [{ id: 'ci1', familyId: 'f1', token: 'banquet-liseron' }]
  let refuse = true
  const stub = await host(page, {
    'GET auth/me': () => ({ json: { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: true, demo: false } }),
    'GET families': () => ({ json: { families: [fam('f1', 'Léa', 'Julie', { email: 'j@example.com' })] } }),
    'GET circle-invite': () => ({ json: { invites } }),
    'POST circle-invite': () => (refuse ? { status: 429, json: { error: cap } } : { json: { id: 'ci1', token: 'banquet-liseron', sent: true } }),
    'DELETE circle-invite': () => (refuse ? { status: 404, json: { error: 'Introuvable.' } } : ((invites = []), { json: { ok: true } })),
  })
  await page.goto('/amis')
  await page.locator('.friend > summary').first().click()
  const fold = page.locator('details.more', { hasText: 'Inviter dans mon cercle' })
  await fold.locator('summary').click()
  const buttons = fold.locator('.cluster')
  await buttons.getByRole('button', { name: 'Envoyer par courriel' }).click()
  await expect(buttons.getByRole('alert')).toHaveText(cap)
  await expect(fold.getByRole('status')).toHaveCount(0)
  await buttons.getByRole('button', { name: 'Retirer le code' }).click()
  await expect(buttons.getByRole('alert')).toHaveText('Introuvable.')
  await expect(page.getByRole('alert')).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  refuse = false
  await buttons.getByRole('button', { name: 'Envoyer par courriel' }).click()
  await expect(fold.getByRole('status')).toHaveText('Courriel envoyé.')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await buttons.getByRole('button', { name: 'Retirer le code' }).click()
  await expect(fold.getByRole('button', { name: 'Créer le code' })).toBeVisible()
  await expect(fold.getByRole('status')).toHaveCount(0)
  expect(stub.calls.filter((c) => c.method === 'DELETE').map((c) => c.body)).toEqual([{ id: 'ci1' }, { id: 'ci1' }])
})

test('the other parent’s link: a refused « Retirer » says so by that link, offline too, and is off while it runs', async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  let invites = [{ id: 'p1', token: 'premier-lien' }, { id: 'p2', token: 'second-lien' }]
  await host(page, { 'GET parent-invite': () => ({ json: { invites } }) })
  let how: 'refuse' | 'drop' | 'ok' = 'refuse'
  let answer = () => {}
  let tries = 0
  await page.route('**/api/parent-invite', async (r) => {
    if (r.request().method() !== 'DELETE') return r.fallback()
    const held = new Promise<void>((ok) => { answer = ok })
    tries++
    await held
    if (how === 'refuse') return r.fulfill({ status: 503, json: { error: 'Le serveur se repose.' } })
    if (how === 'drop') return r.abort('internetdisconnected')
    invites = invites.filter((i) => i.id !== 'p2')
    return r.fulfill({ json: { ok: true } })
  })
  await page.goto('/compte?tab=home')
  const link = (token: string) => page.locator('.card:not(.card--nest)').filter({ has: page.locator('.paper', { hasText: token }) }).last()
  const second = link('second-lien')
  const withdraw = second.getByRole('button', { name: 'Retirer' })
  const attempt = async (n: number) => {
    await withdraw.click()
    await expect.poll(() => tries).toBe(n)
    await expect(withdraw).toBeDisabled()
    await expect(page.getByRole('alert')).toHaveCount(0) // the old words are gone, so the same ones are announced again
    answer()
  }
  await attempt(1)
  await expect(second.getByRole('alert')).toHaveText('Le serveur se repose.')
  await expect(page.getByRole('alert')).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  how = 'drop'
  await context.setOffline(true)
  await attempt(2)
  await expect(second.getByRole('alert')).toHaveText('Ça n’a pas marché. Réessaie.')
  await context.setOffline(false)
  how = 'ok'
  await attempt(3)
  await expect(second).toHaveCount(0)
  await expect(link('premier-lien')).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

const CIRCLE = { circle: { hostName: 'Marc',hostChild: 'Noé', familyChild: 'Léa', used: false } }
test('a visitor opens a circle code: who invites them, nothing more, and a quick account that links at once', async ({ page }) => {
  const stub = await host(page, { 'GET r/banquet-liseron': () => ({ json: CIRCLE }), 'POST r/banquet-liseron/claim': () => ({ status: 201, json: { ok: true } }) }, false)
  await page.goto('/banquet-liseron')
  await expect(page.getByRole('heading', { name: 'Marc t’invite dans son cercle' })).toBeVisible()
  await expect(page.getByText(/Noé et Léa dans le même cercle/)).toBeVisible()
  await expect(page.getByText(/Rien d’autre n’est partagé/)).toBeVisible()
  await page.getByLabel('Votre prénom').fill('Julie')
  await page.locator('input[name=email]').fill('julie@example.com')
  await page.locator('input[name=password]').fill('long-enough-pass')
  await page.getByRole('button', { name: 'Créer mon compte', exact: true }).click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'POST' && c.path === 'r/banquet-liseron/claim')?.body).toEqual({ displayName: 'Julie', email: 'julie@example.com', password: 'long-enough-pass' })
  await expect(page.getByRole('link', { name: 'Te connecter' })).toHaveAttribute('href', '/')
})

test('signed in with an account: the same code asks for one tap, not a new account', async ({ page }) => {
  const stub = await host(page, {
    'GET r/banquet-liseron': () => ({ json: CIRCLE }),
    'GET link-invitation': () => ({ json: { state: 'linkable', hostName: 'Marc', hostChild: 'Noé', familyChild: 'Léa', children: [{ id: 'k0', first_name: 'Léa' }] } }),
    'POST link-invitation': () => ({ json: { state: 'linked' } }),
  })
  await page.goto('/banquet-liseron')
  await expect(page.getByRole('heading', { name: 'Marc t’invite dans son cercle' })).toBeVisible()
  await expect(page.getByLabel('Choisissez un mot de passe')).toHaveCount(0)
  await page.getByRole('region', { name: 'Ajouter à mes amis' }).getByRole('button', { name: 'Ajouter à mes amis' }).click()
  await expect.poll(() => stub.calls.find((c) => c.method === 'POST' && c.path === 'link-invitation')?.body).toEqual({ code: 'banquet-liseron' })
})

test('a code that was already used says so, with the way to sign in', async ({ page }) => {
  await host(page, { 'GET r/banquet-liseron': () => ({ json: { circle: { ...CIRCLE.circle, used: true } } }) }, false)
  await page.goto('/banquet-liseron')
  await expect(page.getByText('Ce lien a déjà servi.')).toBeVisible()
  await expect(page.getByLabel('Choisissez un mot de passe')).toHaveCount(0)
})

// ---- a « fenêtre ouverte » offered to two families: what became of each email is said by that family, and only there ----------

async function openWindow(page: Page, put: Handler) {
  const target = (id: string, kid: string, parent: string) => ({ id, token: `lune-${id}`, reply: null, reply_note: null, parent_name: parent, child_first_name: kid, emailable: 1 })
  await page.setViewportSize({ width: 320, height: 700 })
  const stub = await host(page, {
    'GET auth/me': () => ({ json: { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: true, demo: false } }),
    'GET calendar': () => ({ json: { items: [{ at: soon, type: 'window', id: 'w1', endsAt: soon + 7200, note: null }], birthdays: [], today: '2030-01-01' } }),
    'GET windows': () => ({ json: { windows: [{ id: 'w1', child_id: 'c1', starts_at: soon, ends_at: soon + 7200, note: null, targets: [target('t1', 'Léa', 'Julie'), target('t2', 'Max', 'Anne')] }] } }),
    'PUT windows': put,
  })
  await page.goto('/rencontres')
  await page.locator('details.friend > summary', { hasText: 'Je suis libre' }).click()
  const family = (kid: string) => page.locator('details.friend .linkrow', { hasText: kid })
  const send = (kid: string) => family(kid).getByRole('button', { name: 'Envoyer par courriel' })
  const sent = () => stub.calls.filter((c) => c.method === 'PUT' && c.path === 'windows').map((c) => c.body?.targetId)
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  return { family, send, sent, fits }
}

test('a window sent by email says so by that family, and a second tap sends nothing more', async ({ page }) => {
  const { family, send, sent, fits } = await openWindow(page, () => ({ json: { ok: true } }))
  await send('Max').dblclick()
  await expect(family('Max').getByRole('status')).toHaveText('Courriel envoyé.')
  await expect(send('Max')).toBeDisabled()
  await send('Max').click({ force: true })
  await expect(family('Max').getByRole('button', { name: 'Copier le lien' })).toBeEnabled()
  await expect(family('Léa').getByRole('status')).toHaveCount(0)
  await send('Léa').click()
  await expect(family('Léa').getByRole('status')).toHaveText('Courriel envoyé.')
  expect(sent()).toEqual(['t2', 't1'])
  await fits()
})

test('a window email the server refuses says why by that family, and can be tried again', async ({ page }) => {
  const cap = 'Limite de courriels du jour atteinte. Copie le lien.'
  let refuse = true
  const { family, send, sent, fits } = await openWindow(page, (b) => (refuse && b?.targetId === 't2' ? { status: 429, json: { error: cap } } : { json: { ok: true } }))
  await send('Max').click()
  await expect(family('Max').getByRole('alert')).toHaveText(cap)
  await expect(page.getByRole('alert')).toHaveCount(1)
  await fits()
  await send('Léa').click()
  await expect(family('Léa').getByRole('status')).toHaveText('Courriel envoyé.')
  await expect(family('Max').getByRole('alert')).toHaveText(cap)
  refuse = false
  await send('Max').click()
  await expect(family('Max').getByRole('status')).toHaveText('Courriel envoyé.')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(sent()).toEqual(['t2', 't1', 't2'])
})

test('a window email that gets no answer says so in our words, on a dropped request and with the phone offline', async ({ page, context }) => {
  const { family, send } = await openWindow(page, () => undefined)
  let tries = 0
  let drop = () => {}
  await page.route('**/api/windows', async (r) => {
    if (r.request().method() !== 'PUT') return r.fallback()
    const dropped = new Promise<void>((ok) => { drop = ok })
    tries++
    await dropped
    return r.abort('internetdisconnected')
  })
  const alert = family('Max').getByRole('alert')
  await send('Max').click()
  await expect.poll(() => tries).toBe(1)
  drop()
  await expect(alert).toHaveText('Ça n’a pas marché. Réessaie.')
  await context.setOffline(true)
  await send('Max').click()
  await expect.poll(() => tries).toBe(2)
  await expect(alert).toHaveCount(0) // gone while the new attempt is away, so the same words are announced again
  drop()
  await expect(alert).toHaveText('Ça n’a pas marché. Réessaie.')
  await expect(send('Max')).toBeEnabled()
})
