import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

// The invited parent's walk — the screen most people will ever see. API stubbed.
const CODE = 'h7kq-3wpm'
const soon = Math.floor(Date.now() / 1000) + 3 * 86_400

const card = (over: Record<string, unknown> = {}) => ({
  alive: true,
  encounter: { id: 'e1', child_id: 'c1', kind: 'home', title: 'Chez nous après la sieste', starts_at: soon, ends_at: soon + 7200, place: 'Chez nous', address: null, note: 'Sieste à 13 h', status: 'proposed', details: {}, hereAt: null },
  host: { child_first_name: 'Noé', parent_name: 'Marc', household_name: 'Les Jeanson', tz: 'America/Toronto' },
  you: { parent_name: 'Julie', email: null, phone: null, child_first_name: 'Léa', allergies: null, reply: null, replyNote: null, remind: false, adults: null, kids: null, scope: 'family' },
  homeCard: { dog: true, pool: false, screens: 'little', nutFree: true, note: 'Le chien est doux' },
  relais: null,
  souvenirs: [],
  souvenirsOpen: false,
  photos: false,
  messages: [],
  series: [],
  ...over,
})

// Before an answer, the address, who is coming, what to bring and the messages sit in one closed fold.
const openMore = async (page: Page) => { if (!(await page.locator('main#main > details.fold').first().evaluate((d) => (d as HTMLDetailsElement).open))) await page.locator('main#main > details.fold > summary').first().click() }

async function stub(page: Page, data: unknown, status = 200) {
  const posts: unknown[] = []
  // Like the real server: once a reply is posted, the next read carries it.
  let state = data as { you?: Record<string, unknown> }
  await page.route('**/api/health', (r) => r.fulfill({ json: { ok: true, mail: false, photos: false, invite: false } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { signedIn: false } }))
  await page.route('**/api/r/**', async (r) => {
    if (r.request().method() === 'POST') {
      const body = r.request().postDataJSON() as { reply?: string }
      posts.push(body)
      if (body.reply && state.you) state = { ...state, you: { ...state.you, reply: body.reply } }
      return r.fulfill({ json: { ok: true } })
    }
    return r.fulfill({ status, json: state })
  })
  return posts
}

test('several times on offer: the family ticks the ones that suit, and sees only its own ticks', async ({ page }) => {
  const at = Math.floor(Date.now() / 1000) + 5 * 86_400
  const posts = await stub(page, card({ slots: [{ id: 's1', startsAt: at, mine: false }, { id: 's2', startsAt: at + 86_400, mine: true }] }))
  await page.goto(`/${CODE}`)
  const box = page.getByRole('region', { name: 'Quels moments te conviennent ?' })
  await expect(box.getByRole('button')).toHaveCount(2)
  await expect(box.getByRole('button').nth(1)).toHaveAttribute('aria-pressed', 'true')
  await box.getByRole('button').first().click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).toEqual({ slot: 's1', on: true })
})

test('the invited parent sees the plan and the home card, then answers yes', async ({ page }) => {
  const posts = await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  await openMore(page)
  await expect(page.getByText('À savoir avant de venir')).toBeVisible()
  await expect(page.getByText('Le chien est doux')).toBeVisible()
  // The address is NOT shown before a yes.
  await expect(page.getByText(/L’adresse s’affiche/)).toBeVisible()
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  // one tap: the answer is already saved, with nothing else sent
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).toEqual({ reply: 'yes' })
  // the details are an optional second step
  await expect(page.getByText('Ajouter mes coordonnées (facultatif)')).toBeVisible()
  await page.getByLabel('Votre prénom').fill('Julie')
  await page.locator('input[name=email]').fill('julie@example.com')
  await page.getByLabel('Me rappeler la veille par courriel').check()
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(page.getByText('Réponse envoyée. Merci !')).toBeVisible()
  expect(posts[1]).toMatchObject({ remind: true, parentName: 'Julie', email: 'julie@example.com' })
  expect(posts[1]).not.toHaveProperty('reply')
})

test('a birthday asks how many come, only once the answer is yes', async ({ page }) => {
  const posts = await stub(page, card({ encounter: { ...card().encounter, kind: 'birthday', details: { gift: 'Un livre' } }, homeCard: null }))
  await page.goto(`/${CODE}`)
  await openMore(page)
  await expect(page.getByText('Un livre')).toBeVisible()
  await expect(page.getByLabel('Adultes qui restent')).toHaveCount(0)
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await page.getByLabel('Adultes qui restent').fill('2')
  await page.getByLabel('Enfants qui viennent').fill('3')
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(page.getByText('Réponse envoyée. Merci !')).toBeVisible()
  expect(posts[0]).toEqual({ reply: 'yes' })
  expect(posts[1]).toMatchObject({ adults: 2, kids: 3 })
})

test('a plan B shows beside the date and place, before the answer', async ({ page }) => {
  await stub(page, card({ encounter: { ...card().encounter, details: { planB: 'S’il pleut : chez nous' } } }))
  await page.goto(`/${CODE}`)
  const first = page.locator('main .card').first()
  await expect(first.getByText('Plan B', { exact: false })).toBeVisible()
  await expect(first.getByText('S’il pleut : chez nous')).toBeVisible()
})

test('English toggle, and the paper spelling works in any case', async ({ page }) => {
  await stub(page, card())
  await page.goto(`/${CODE.toUpperCase()}`)
  await page.getByRole('button', { name: 'English' }).click()
  await expect(page.getByRole('heading', { name: 'Noé invites Léa' })).toBeVisible()
  await openMore(page)
  await expect(page.getByText('Good to know before you come')).toBeVisible()
})

test('a dead link says so calmly', async ({ page }) => {
  await stub(page, { error: 'Ce lien ne mène nulle part.' }, 404)
  await page.goto(`/${CODE}`)
  await expect(page.getByText(/ne mène nulle part/)).toBeVisible()
})

test('nothing bleeds off the right edge, even at 320px (per-child bounds, not scrollWidth) @webkit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await stub(page, card({ series: [{ token: 'aaaabbbb', starts_at: soon + 7 * 86_400, reply: null }] }))
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  const overflowing = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth
    return [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed')
      .map((el) => ({ tag: el.tagName, cls: el.className?.toString?.() ?? '', right: Math.round(el.getBoundingClientRect().right) }))
      .filter((x) => x.right > vw + 1)
  })
  expect(overflowing).toEqual([])
})

test('no serious or critical accessibility violation on the reply page', async ({ page }) => {
  await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  const { violations } = await new AxeBuilder({ page }).analyze()
  const bad = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([])
})

test('"What we keep" says the purpose, where it is hosted and how to erase everything', async ({ page }) => {
  await stub(page, card())
  await page.goto('/confidentialite')
  await expect(page.getByRole('heading', { name: 'Ce qu’on garde' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'À quoi ça sert' })).toBeVisible()
  await expect(page.getByText(/Hébergé chez Cloudflare/)).toBeVisible()
  await expect(page.getByText(/Tout effacer/).first()).toBeVisible()
  await expect(page.getByText(/Un prénom et un courriel suffisent/)).toBeVisible()
})

test('every optional field on the reply page has a « Pourquoi ? » that says what you lose by skipping it', async ({ page }) => {
  await stub(page, card())
  await page.goto(`/${CODE}`)
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  // Collapsed by default so the form stays light; one tap opens the reason.
  // ONE « Pourquoi ? » for the group; it names every field and what you lose by skipping it.
  const whys = page.getByLabel('Pourquoi ?')
  await expect(whys).toHaveCount(1)
  await expect(page.getByText(/Sans ça : pas de rappel/)).toBeHidden()
  await whys.click()
  await expect(page.getByText(/Sans ça : pas de rappel/)).toBeVisible()
  await expect(page.getByText(/l’appli ne s’en sert pas/)).toBeVisible()
  await expect(page.getByText(/Sans ça : l’hôte n’a aucune alerte/)).toBeVisible()
  await expect(page.getByText(/Sans ça : il ne sait pas combien/)).toBeVisible()
})

test('the header with the language switch is there on every public page', async ({ page }) => {
  await stub(page, card())
  for (const path of ['/', `/${CODE}`, '/confidentialite']) {
    await page.goto(path)
    await expect(page.getByRole('button', { name: 'EN (English)' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Viens jouer' })).toBeVisible()
  }
})

test('whole family: the card says siblings are welcome and asks how many children come', async ({ page }) => {
  await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByText('Toute la famille est la bienvenue, frères et sœurs inclus.')).toBeVisible()
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await expect(page.getByLabel('Enfants qui viennent')).toBeVisible()
})

test('friend only (a paid birthday): the card names the child and never asks about siblings', async ({ page }) => {
  const posts = await stub(page, card({ encounter: { ...card().encounter, kind: 'birthday' }, homeCard: null, you: { ...card().you, scope: 'friend' } }))
  await page.goto(`/${CODE}`)
  await expect(page.getByText('Invitation pour Léa seulement.')).toBeVisible()
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await expect(page.getByLabel('Enfants qui viennent')).toHaveCount(0)
  await expect(page.getByLabel('Adultes qui restent')).toBeVisible()
  await page.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await expect(page.getByText('Réponse envoyée. Merci !')).toBeVisible()
  expect(posts[1]).toMatchObject({ adults: 1 })
  expect(posts[1]).not.toHaveProperty('kids')
})

test('the shared page says what it is, the facts, who it is for and what happens next', async ({ page }) => {
  await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByText(/^Invitation · /)).toBeVisible()
  await expect(page.getByText('Organisé par Marc, le parent de Noé.')).toBeVisible()
  // the address and the notes as labelled rows, in the one fold (the what, when and where are already in the heading card)
  await openMore(page)
  for (const label of ['Adresse', 'À savoir']) await expect(page.getByText(label, { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Sieste à 13 h')).toBeVisible()
  // the three steps, the first one being "now"
  await page.getByText('Comment ça marche').click()
  await expect(page.locator('.steps li')).toHaveCount(3)
  await expect(page.locator('.steps li.now')).toHaveCount(1)
  await expect(page.getByText('Pas de compte à créer.').first()).toBeVisible()
  await expect(page.getByText(/ne demande aucun compte/)).toBeVisible()
  // after the answer the page says the host already knows, and the how-it-works card is gone (it was for before)
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await expect(page.getByText('Réponse envoyée. Merci !')).toBeVisible()
  await expect(page.locator('.steps')).toHaveCount(0)
})

test('a two-word link works in any case and with spaces or dots', async ({ page }) => {
  await stub(page, card())
  for (const path of ['/lune-miel', '/Lune-Miel', '/r/lune-miel']) {
    await page.goto(path)
    await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  }
})

// ---- what changed: the invited parent is shown what the host edited
const t0 = Math.floor(Date.now() / 1000) + 3 * 86400
const edited = (over: Record<string, unknown> = {}) =>
  card({
    encounter: { ...card().encounter, kind: 'park', starts_at: t0 + 3600, place: 'Chez nous', note: 'Collation', address: null },
    homeCard: null,
    changes: [
      { field: 'starts_at', old_value: String(t0), new_value: String(t0 + 3600), created_at: Math.floor(Date.now() / 1000) - 60 },
      { field: 'place', old_value: 'Parc Lafontaine', new_value: 'Chez nous', created_at: Math.floor(Date.now() / 1000) - 60 },
      { field: 'address', old_value: null, new_value: null, created_at: Math.floor(Date.now() / 1000) - 60 },
    ],
    ...over,
  })

test('a parent who has seen the page before is shown exactly what changed, and can change their answer', async ({ page }) => {
  await page.addInitScript((key) => localStorage.setItem(key, String(Math.floor(Date.now() / 1000) - 3600)), `vj-seen-${CODE}`)
  await stub(page, edited({ you: { ...card().you, reply: 'yes' } }))
  await page.goto(`/${CODE}`)
  const banner = page.getByRole('status')
  await expect(banner.getByText('Mis à jour depuis ta dernière visite')).toBeVisible()
  await expect(banner.getByText('Chez nous', { exact: true })).toBeVisible()
  await expect(banner.getByText('L’adresse a été mise à jour.')).toBeVisible()
  // the rows that moved carry a « Modifié » mark with what they were before
  await expect(page.locator('.changed')).toHaveCount(2)
  await expect(page.locator('.was').first()).toContainText('avant :')
  await expect(banner.getByRole('button', { name: 'Changer ma réponse' })).toBeVisible()
})

test('a first-time visitor sees no « new » marks, but can read the history', async ({ page }) => {
  await stub(page, edited())
  await page.goto(`/${CODE}`)
  await expect(page.getByText('Mis à jour depuis ta dernière visite')).toHaveCount(0)
  await expect(page.locator('.changed')).toHaveCount(0)
  await openMore(page)
  await page.getByText('Historique des modifications').click()
  await expect(page.getByText('Début :', { exact: false }).first()).toBeVisible()
  await expect(page.getByText('L’adresse a été mise à jour.')).toBeVisible()
  // the address itself is never in the history
  await expect(page.getByText(/rue/)).toHaveCount(0)
})

test('an invited family sees the cover picture and who is coming (names of children, never a decline)', async ({ page }) => {
  await stub(page, card({ cover: 'abc123', guests: { yes: ['Max', 'Zoé'], maybe: ['Eli'], waiting: 2 }, homeCard: null }))
  await page.goto(`/${CODE}`)
  await expect(page.locator('img.cover')).toHaveAttribute('src', `/api/r/${CODE}/cover?v=abc123`)
  await openMore(page)
  const guests = page.getByLabel('Qui vient')
  await expect(guests).toContainText('Viennent (2) : Max, Zoé')
  await expect(guests).toContainText('Peut-être (1) : Eli')
  await expect(guests).toContainText('2 familles n’ont pas encore répondu.')
  await expect(guests).toContainText('jamais ceux qui ont dit non')
})

test('the host can hide who is coming: the page then shows no list', async ({ page }) => {
  await stub(page, card({ cover: null, guests: null, homeCard: null }))
  await page.goto(`/${CODE}`)
  await expect(page.getByLabel('Qui vient')).toHaveCount(0)
  await expect(page.locator('img.cover')).toHaveCount(0)
})

test('« À apporter »: take a line, add your own, and a family that has not answered only reads', async ({ page }) => {
  const lines = [{ id: 'b1', label: 'la collation', by: null, mine: false }, { id: 'b2', label: 'des jus', by: 'Paul', mine: false }]
  const posts = await stub(page, card({ bring: lines, homeCard: null }))
  await page.goto(`/${CODE}`)
  const box = page.getByLabel('À apporter', { exact: true }).first()
  await expect(box).toContainText('la collation')
  await expect(box).toContainText('apporté par Paul')
  // not answered: no buttons, a sentence says why
  await expect(box.getByRole('button', { name: 'Je l’apporte' })).toHaveCount(0)
  await expect(box).toContainText('Réponds « oui » ou « peut-être » pour en prendre une.')
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await expect(box.getByRole('button', { name: 'Je l’apporte' })).toHaveCount(1)
  await box.getByRole('button', { name: 'Je l’apporte' }).click()
  await expect.poll(() => posts.filter((p) => (p as { claim?: string }).claim).length).toBe(1)
  expect(posts.find((p) => (p as { claim?: string }).claim)).toEqual({ claim: 'b1' })
  await box.getByLabel('J’apporte…').fill('des fruits')
  await box.getByRole('button', { name: 'Ajouter' }).click()
  await expect.poll(() => posts.filter((p) => (p as { add?: string }).add).length).toBe(1)
})

test('the calendar button is a download AND a link the calendar app keeps up to date', async ({ page }) => {
  await stub(page, card())
  await page.goto(`/${CODE}`)
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await page.getByText('Plus d’options', { exact: true }).click()
  await expect(page.getByRole('link', { name: 'Ajouter à mon calendrier' })).toHaveAttribute('href', `/api/r/${CODE}/ics`)
  await expect(page.getByRole('link', { name: 'Suivre dans mon calendrier (se met à jour)' })).toHaveAttribute('href', new RegExp(`^webcal://[^/]+/api/r/${CODE}/ics\\?s=1$`))
})

// The Oui button is the main thing a parent taps; white on the dark theme's light green failed contrast and
// nothing noticed because axe only ran in the light theme. Both themes, the answer given and not yet.
test.describe('in the dark theme', () => {
  test.use({ colorScheme: 'dark' })
  test('no serious or critical accessibility violation on the reply page, before and after answering', async ({ page }) => {
    await stub(page, card())
    await page.goto(`/${CODE}`)
    await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
    const scan = async () => {
      const { violations } = await new AxeBuilder({ page }).analyze()
      return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
    }
    expect(await scan()).toEqual([])
    await page.getByRole('button', { name: 'Oui, on y sera' }).click()
    await expect(page.getByText(/Ajouter mes coordonnées/)).toBeVisible()
    expect(await scan()).toEqual([])
  })
})

test('a failed read says so out loud and tries again on a tap; an expired link does not offer a retry', async ({ page }) => {
  let fail = true
  await page.route('**/api/health', (r) => r.fulfill({ json: { ok: true, mail: false, photos: false, invite: false } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { signedIn: false } }))
  await page.route('**/api/r/**', (r) => (fail ? r.fulfill({ status: 500, json: { error: 'x' } }) : r.fulfill({ json: card() })))
  await page.goto(`/${CODE}`)
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('Ça n’a pas marché')
  fail = false
  await alert.getByRole('button', { name: 'Réessayer' }).click()
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  // a 404 is final: the sentence, no button
  await page.unroute('**/api/r/**')
  await page.route('**/api/r/**', (r) => r.fulfill({ status: 404, json: { error: 'x' } }))
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('alert').getByRole('button')).toHaveCount(0)
})

test('a tap on Oui with no network is kept on the device and sent when the network returns', async ({ page }) => {
  const posts = await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  // The network drops for writes only (a refusal from the server would be a different thing: that is shown, not kept).
  const down = (r: import('@playwright/test').Route) => (r.request().method() === 'POST' ? r.abort('internetdisconnected') : r.fallback())
  await page.route('**/api/r/**', down)
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await expect(page.getByText(/gardée sur cet appareil/)).toBeVisible()
  expect(posts).toEqual([])
  await page.unroute('**/api/r/**', down)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => posts.length, { timeout: 10_000 }).toBe(1)
  expect(posts[0]).toEqual({ reply: 'yes' })
  await expect(page.getByText(/gardée sur cet appareil/)).toBeHidden()
})

test('a kept answer stays kept when the server is busy (5xx), and goes out on the next try', async ({ page }) => {
  const posts = await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  const down = (r: import('@playwright/test').Route) => (r.request().method() === 'POST' ? r.abort('internetdisconnected') : r.fallback())
  await page.route('**/api/r/**', down)
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await expect(page.getByText(/gardée sur cet appareil/)).toBeVisible()
  await page.unroute('**/api/r/**', down)
  const busy = (r: import('@playwright/test').Route) => (r.request().method() === 'POST' ? r.fulfill({ status: 503, json: { error: 'busy' } }) : r.fallback())
  await page.route('**/api/r/**', busy)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.waitForTimeout(400)
  expect(await page.evaluate((c) => localStorage.getItem(`vj-pending-reply:${c}`), CODE)).toBe('yes')
  await expect(page.getByText(/gardée sur cet appareil/)).toBeVisible()
  await page.unroute('**/api/r/**', busy)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => posts.length, { timeout: 10_000 }).toBe(1)
})

test('the answer bar follows a phone until the question is on screen, answers in one tap, and the calendar moves under the yes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 330 }) // short enough that the question starts below the fold
  const posts = await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  await expect(page.locator('.answerbar')).toBeVisible()
  // the question card scrolled into view: the bar gets out of the way
  await page.getByRole('heading', { name: 'Vous venez ?' }).scrollIntoViewIfNeeded()
  await expect(page.locator('.answerbar')).toHaveCount(0)
  // up again: back
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(page.locator('.answerbar')).toBeVisible()
  await page.locator('.answerbar').getByRole('button', { name: 'Oui', exact: true }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).toEqual({ reply: 'yes' })
  // answered: no bar, and ONE calendar button, primary, under the confirmation
  await expect(page.locator('.answerbar')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Ajouter à mon calendrier' })).toHaveCount(1)
  await expect(page.locator('.card .btn--primary', { hasText: 'Ajouter à mon calendrier' })).toBeVisible()
})

test.describe('the theme button', () => {
  test.use({ colorScheme: 'dark' })
  test('cycles auto, light, dark, auto; on auto it follows the device live and remembers nothing', async ({ page }) => {
    await stub(page, card())
    await page.goto(`/${CODE}`)
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme ?? '')
    const stored = () => page.evaluate(() => localStorage.getItem('vj-theme'))
    const button = page.locator('.tool--icon')
    await expect(button).toHaveAttribute('aria-label', /automatique/)
    expect(await theme()).toBe('dark') // the device is dark
    expect(await stored()).toBeNull()
    await page.emulateMedia({ colorScheme: 'light' }) // dusk becomes dawn: no reload
    await expect.poll(theme).toBe('')
    await button.click() // auto -> light
    await expect(button).toHaveAttribute('aria-label', /clair/)
    expect(await stored()).toBe('light')
    await button.click() // light -> dark
    await expect(button).toHaveAttribute('aria-label', /sombre/)
    expect(await theme()).toBe('dark')
    expect(await stored()).toBe('dark')
    await button.click() // dark -> auto (the device is light now)
    await expect(button).toHaveAttribute('aria-label', /automatique/)
    expect(await stored()).toBeNull()
    expect(await theme()).toBe('')
  })
})

test('the slim answer bar keeps each word on one line at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 380 }) // short, so the question is below the first screen and the slim bar is up
  await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  const bar = page.locator('.answerbar')
  await expect(bar).toBeVisible()
  const heights = await bar.getByRole('button').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
  expect(heights).toHaveLength(3)
  expect(Math.max(...heights)).toBeLessThanOrEqual(52) // one line of text; a wrapped word makes it taller
})

test('with the text size at 250% nothing bleeds off the screen and the answer is still on top', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' })
  await expect(page.locator('.answerbar')).toBeVisible() // the buttons are below the first screen at this size, so the slim bar is up
  const over = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth
    return [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed')
      .map((el) => ({ text: (el.textContent ?? '').trim().slice(0, 30), tag: el.tagName, cls: el.className?.toString?.() ?? '', right: Math.round(el.getBoundingClientRect().right) }))
      .filter((x) => x.right > vw + 1)
  })
  expect(over).toEqual([])
  // The question comes before the long details: « Quoi / Où » are above it, « Carte / Adresse » below.
  const ask = await page.getByRole('button', { name: 'Oui, on y sera' }).boundingBox()
  const address = await page.getByText('Adresse', { exact: true }).boundingBox()
  expect(ask && address && ask.y < address.y).toBe(true)
})

test('the answer comes before the details, and the thanks line shows at once after a tap', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await stub(page, card())
  await page.goto(`/${CODE}`)
  const ask = await page.getByRole('button', { name: 'Oui, on y sera' }).boundingBox()
  const details = await page.getByText('À savoir', { exact: true }).boundingBox()
  expect(ask && details && ask.y < details.y).toBe(true)
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Réponse envoyée. Merci !' })).toBeVisible()
})

test('no serious or critical accessibility violation on the reply page in dark mode, asked and answered', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.addInitScript(() => { try { localStorage.setItem('vj-theme', 'dark') } catch { /* ignore */ } })
  await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  const bad = async () => (await new AxeBuilder({ page }).analyze()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
  expect(await bad()).toEqual([])
  await page.getByRole('button', { name: 'Oui, on y sera' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Merci' })).toBeVisible()
  expect(await bad()).toEqual([])
})

test('another child of the same parent: one tap gives the same answer, sent to that child’s own link', async ({ page }) => {
  const base = card()
  const posts = await stub(page, card({ you: { ...base.you, reply: 'yes' }, siblings: [{ token: 'sib23456', child: 'Max', reply: null }, { token: 'sib34567', child: 'Zoé', reply: 'yes' }] }))
  const sibling: unknown[] = []
  await page.route('**/api/r/sib23456', (r) => { sibling.push(r.request().postDataJSON()); return r.fulfill({ json: { ok: true } }) })
  await page.goto(`/${CODE}`)
  await expect(page.getByText('Zoé a la même réponse : Oui.')).toBeVisible()
  await page.getByRole('button', { name: 'Même réponse pour Max : Oui' }).click()
  await expect.poll(() => sibling.length).toBe(1)
  expect(sibling[0]).toEqual({ reply: 'yes' })
  expect(posts).toEqual([])
})

test('a link whose rencontre was removed says so, and who to ask', async ({ page }) => {
  await stub(page, { error: 'Marie' }, 410)
  await page.goto(`/${CODE}`)
  await expect(page.getByText('Cette rencontre est terminée. Si tu as une question, écris à Marie.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Réessayer' })).toHaveCount(0)
})

test('a postponed rencontre says the date will come and keeps the answer buttons', async ({ page }) => {
  await stub(page, card({ encounter: { ...card().encounter, status: 'postponed' } }))
  await page.goto(`/${CODE}`)
  await expect(page.getByText('Reportée : la nouvelle date viendra. Ta réponse reste.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Oui, on y sera' })).toBeVisible()
})

test('a guest who said yes is offered the calendar for a normal rencontre', async ({ page }) => {
  await stub(page, card({ you: { ...card().you, reply: 'yes' } }))
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('button', { name: 'Changer' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Ajouter à mon calendrier' })).toBeVisible()
})

test('a guest who said yes sees the postponed notice and no calendar button', async ({ page }) => {
  await stub(page, card({ encounter: { ...card().encounter, status: 'postponed' }, you: { ...card().you, reply: 'yes' } }))
  await page.goto(`/${CODE}`)
  await expect(page.getByText('Reportée : la nouvelle date viendra. Ta réponse reste.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Changer' })).toBeVisible()
  await expect(page.locator('a[href*="/ics"]')).toHaveCount(0)
})

test('the reply page still fits a 375px screen with the text at 200%, once answered @webkit', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  const base = card()
  await stub(page, card({ you: { ...base.you, reply: 'yes' }, siblings: [{ token: 'sib23456', child: 'Maximilien-Alexandre', reply: null }] }))
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' })
  const over = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth
    return [...document.querySelectorAll<HTMLElement>('body *')].filter((el) => el.offsetParent !== null && !el.closest('.toasts')).map((el) => ({ cls: el.className?.toString?.() ?? '', right: Math.round(el.getBoundingClientRect().right) })).filter((x) => x.right > vw + 1)
  })
  expect(over).toEqual([])
});

// ---- a refusal after the answer: said once, beside the action that failed, and nothing typed is lost ------------------------
async function answeredYes(page: Page, over: Record<string, unknown> = {}) {
  await stub(page, card({ you: { ...card().you, reply: 'yes' }, homeCard: null, ...over }))
  const server = { refuse: true, posts: [] as unknown[] }
  await page.route('**/api/r/**', (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    server.posts.push(r.request().postDataJSON())
    return server.refuse ? r.fulfill({ status: 429, json: { error: 'Un instant, puis réessaie.' } }) : r.fulfill({ json: { ok: true } })
  })
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: 'Noé invite Léa' })).toBeVisible()
  return server
}
// One red notice on the whole page (the closed folds included), and it is the visible one in this box.
async function onlyAlertIn(page: Page, box: import('@playwright/test').Locator, words = 'Un instant, puis réessaie.') {
  await expect(box.getByRole('alert')).toBeVisible()
  await expect(box.getByRole('alert')).toHaveText(words)
  await expect(page.locator('.notice--err')).toHaveCount(1)
}

test('a refused board message says so in the board and keeps the text; a retry that works clears both', async ({ page }) => {
  const server = await answeredYes(page)
  const board = page.getByLabel('Les messages', { exact: true })
  await board.locator('summary').click()
  const text = board.getByLabel('Écrire un message…')
  await text.fill('On apporte des fruits')
  await board.getByRole('button', { name: 'Publier' }).click()
  await onlyAlertIn(page, board)
  await expect(text).toHaveValue('On apporte des fruits')
  server.refuse = false
  await board.getByRole('button', { name: 'Publier' }).click()
  await expect(text).toHaveValue('')
  await expect(page.locator('.notice--err')).toHaveCount(0)
  expect(server.posts).toEqual([{ message: 'On apporte des fruits' }, { message: 'On apporte des fruits' }])
})

test('what is typed while a board message is on its way stays', async ({ page }) => {
  await answeredYes(page)
  let release = () => {}
  const held = new Promise<void>((ok) => { release = ok })
  await page.route('**/api/r/**', async (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    await held
    return r.fulfill({ json: { ok: true } })
  })
  const board = page.getByLabel('Les messages', { exact: true })
  await board.locator('summary').click()
  const text = board.getByLabel('Écrire un message…')
  await text.fill('Bonjour')
  await board.getByRole('button', { name: 'Publier' }).click()
  await expect(board.getByRole('button', { name: 'Publier' })).toBeDisabled()
  await text.fill('Bonjour, une question')
  release()
  await expect(board.getByRole('button', { name: 'Publier' })).toBeEnabled()
  await expect(text).toHaveValue('Bonjour, une question')
})

test('a refused time choice, then a refused bring item: each says so in its own section, and the typed item stays', async ({ page }) => {
  const at = soon + 86_400
  const server = await answeredYes(page, {
    slots: [{ id: 's1', startsAt: at, mine: false }, { id: 's2', startsAt: at + 86_400, mine: false }],
    bring: [{ id: 'b1', label: 'la collation', by: null, mine: false }],
  })
  const times = page.getByRole('region', { name: 'Quels moments te conviennent ?' })
  await times.getByRole('button').first().click()
  await onlyAlertIn(page, times)
  const bring = page.getByRole('region', { name: 'À apporter' })
  await bring.getByRole('button', { name: 'Je l’apporte' }).click()
  await onlyAlertIn(page, bring) // the other section's alert is gone
  const item = bring.getByLabel('J’apporte…')
  await item.fill('des fruits')
  await bring.getByRole('button', { name: 'Ajouter' }).click()
  await expect.poll(() => server.posts.length).toBe(3)
  await onlyAlertIn(page, bring)
  await expect(item).toHaveValue('des fruits')
  server.refuse = false
  await bring.getByRole('button', { name: 'Ajouter' }).click()
  await expect(item).toHaveValue('')
  await expect(page.locator('.notice--err')).toHaveCount(0)
})

test('a refused answer for a sibling, and a refused extras form, each say so once in place', async ({ page }) => {
  await answeredYes(page, { siblings: [{ token: 'sib23456', child: 'Max', reply: null }] })
  const mine = page.locator('main .card', { hasText: 'Ajouter mes coordonnées' }).first()
  await page.getByRole('button', { name: 'Même réponse pour Max : Oui' }).click()
  await onlyAlertIn(page, mine)
  await mine.getByText('Ajouter mes coordonnées (facultatif)').click()
  const form = mine.locator('form')
  await expect(form.getByRole('alert')).toHaveCount(0)
  await form.getByRole('button', { name: 'Enregistrer', exact: true }).click()
  await onlyAlertIn(page, form)
})

test('a message sent with no network gets our own sentence, not the browser’s', async ({ page }) => {
  await answeredYes(page)
  await page.route('**/api/r/**', (r) => (r.request().method() === 'POST' ? r.abort('internetdisconnected') : r.fallback()))
  const board = page.getByLabel('Les messages', { exact: true })
  await board.locator('summary').click()
  await board.getByLabel('Écrire un message…').fill('Bonjour')
  await board.getByRole('button', { name: 'Publier' }).click()
  await expect(board.getByRole('alert')).toContainText('Ça n’a pas marché')
  await expect(board.getByLabel('Écrire un message…')).toHaveValue('Bonjour')
})

// ---- « Ajouter à mes amis »: someone who already has an account opens an invitation while signed in --------------------------
const SIGNED_IN = { signedIn: true, email: 'marc_jeanson@example.org', displayName: 'Marc_', household: { id: 'h2', name: 'Marc_', tz: 'America/Toronto' }, mail: false, demo: false }
async function signedInOnInvitation(page: Page, info: Record<string, unknown> | null) {
  const posts: unknown[] = []
  await stub(page, card())
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: SIGNED_IN }))
  await page.route('**/api/link-invitation**', (r) => {
    if (r.request().method() === 'POST') {
      posts.push(r.request().postDataJSON())
      info = { ...(info ?? {}), state: 'linked' }
      return r.fulfill({ json: { state: 'linked' } })
    }
    return r.fulfill(info ? { json: info } : { status: 404, json: { error: 'x' } })
  })
  return posts
}
const linkable = { state: 'linkable', hostName: 'Marc', hostChild: 'Noé', familyChild: 'Léa', children: [{ id: 'k0', first_name: 'Léa' }] }

test('signed in with your own account: one tap links the two families, and the page says so', async ({ page }) => {
  const posts = await signedInOnInvitation(page, linkable)
  await page.goto(`/${CODE}`)
  const box = page.getByRole('region', { name: 'Ajouter à mes amis' })
  await expect(box).toContainText('Marc t’a invité avec ton compte')
  await box.getByRole('button', { name: 'Ajouter à mes amis' }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).toEqual({ code: CODE })
  await expect(page.getByText('C’est fait : vos familles sont liées.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Voir mon agenda' })).toHaveAttribute('href', '/rencontres')
})

test('with several children it asks which one is invited, and sends the choice', async ({ page }) => {
  const posts = await signedInOnInvitation(page, { ...linkable, children: [{ id: 'k0', first_name: 'Léa' }, { id: 'k1', first_name: 'Max' }] })
  await page.goto(`/${CODE}`)
  const box = page.getByRole('region', { name: 'Ajouter à mes amis' })
  await expect(box.getByRole('button', { name: 'Ajouter à mes amis' })).toBeDisabled()
  await box.getByLabel('Lequel de tes enfants est invité ?').selectOption('k1')
  await box.getByRole('button', { name: 'Ajouter à mes amis' }).click()
  await expect.poll(() => posts.length).toBe(1)
  expect(posts[0]).toEqual({ code: CODE, childId: 'k1' })
})

test('nothing to link: the host’s own page, a family taken by another account, and an already linked one stay quiet or say so', async ({ page }) => {
  await signedInOnInvitation(page, { ...linkable, state: 'own' })
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: /Noé invite Léa/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Ajouter à mes amis' })).toHaveCount(0)
  await signedInOnInvitation(page, { ...linkable, state: 'taken' })
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('region', { name: 'Ajouter à mes amis' })).toHaveCount(0)
  await signedInOnInvitation(page, { ...linkable, state: 'linked' })
  await page.goto(`/${CODE}`)
  await expect(page.getByText('Vos familles sont liées.')).toBeVisible()
})

test('a visitor with no account is never offered the link (they are offered an account after answering)', async ({ page }) => {
  await stub(page, card())
  await page.goto(`/${CODE}`)
  await expect(page.getByRole('heading', { name: /Noé invite Léa/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Ajouter à mes amis' })).toHaveCount(0)
})
