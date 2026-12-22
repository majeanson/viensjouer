import { expect, test, type Page } from '@playwright/test'
import { child, fam } from './fixtures'

// What a screen reader is given, read off the accessibility tree (not a real VoiceOver or TalkBack pass: that is
// still a human step). The invited parent's page is the one that matters, so it is held to: a main region and a skip
// link, headings that go h1 then h2, the three answers named as one group, a time range that is spoken, and an error
// that is announced.
const soon = Math.floor(Date.now() / 1000) + 3 * 86_400

async function reply(page: Page, fail = false) {
  await page.route('**/api/health', (r) => r.fulfill({ json: { ok: true, mail: false, photos: false, invite: false } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { signedIn: false } }))
  await page.route('**/api/r/**', async (r) => {
    if (r.request().method() === 'POST') return fail ? r.fulfill({ status: 500, json: { error: 'Oups, réessaie.' } }) : r.fulfill({ json: { ok: true } })
    return r.fulfill({
      json: {
        alive: true,
        encounter: { id: 'e1', child_id: 'c1', kind: 'park', title: 'Au parc', starts_at: soon, ends_at: soon + 7200, place: 'Parc', address: null, note: null, status: 'proposed', details: {} },
        host: { child_first_name: 'Noé', parent_name: 'Marc', household_name: 'H', tz: 'America/Toronto' },
        you: { parent_name: 'Julie', email: null, phone: null, child_first_name: 'Léa', allergies: null, reply: null, replyNote: null, remind: false, adults: null, kids: null, scope: 'family' },
        homeCard: null, relais: null, souvenirs: [], souvenirsOpen: false, photos: false, messages: [], series: [], bring: [], changes: [], guests: null, cover: null,
      },
    })
  })
}

test('the invitation has a main region, a skip link that lands in it, and headings that go h1 then h2', async ({ page }) => {
  await reply(page)
  await page.goto('/h7kq-3wpm')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(page.getByRole('main')).toHaveCount(1)
  await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible()
  const levels = await page.locator('h1, h2, h3, h4').evaluateAll((els) => els.map((e) => Number(e.tagName[1])))
  for (let i = 1; i < levels.length; i++) expect(levels[i] - levels[i - 1], `heading levels ${levels.join(',')}`).toBeLessThanOrEqual(1)
  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: 'Aller au contenu' })
  await expect(skip).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
})

test('the three answers are one named group, and the time range is spoken', async ({ page }) => {
  await reply(page)
  await page.goto('/h7kq-3wpm')
  const group = page.getByRole('group', { name: 'Vous venez ?' }).first()
  await expect(group.getByRole('button')).toHaveCount(3)
  // « → » is drawn but hidden from the tree; the word is there for those who listen
  const range = page.locator('p', { has: page.locator('.sr-only', { hasText: 'jusqu’à' }) })
  await expect(range.locator('[aria-hidden="true"]', { hasText: '→' })).toHaveCount(1)
  await expect(range.locator('.sr-only', { hasText: 'jusqu’à' })).toHaveCount(1)
})

test('a refused answer is announced as an alert', async ({ page }) => {
  await reply(page, true)
  await page.goto('/h7kq-3wpm')
  await page.getByRole('button', { name: 'Oui, on y sera' }).first().click()
  await expect(page.getByRole('alert')).toBeVisible()
})

// A signed-in host whose writes are refused: path -> the message the server gives.
async function host(page: Page, refused: Record<string, string>) {
  await page.route('**/api/**', async (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api/', '')
    if (r.request().method() !== 'GET') return refused[path] ? r.fulfill({ status: 400, json: { error: refused[path] } }) : r.fulfill({ json: { ok: true } })
    const answers: Record<string, unknown> = {
      health: { ok: true, mail: false, photos: false, invite: false },
      'auth/me': { signedIn: true, email: 'm@example.com', displayName: 'Marc', household: { id: 'h', name: 'H', tz: 'America/Toronto' }, mail: false, demo: false },
      children: { children: [child] },
      families: { families: [fam('f1', 'Léa', 'Julie')] },
      groups: { groups: [] },
    }
    return r.fulfill({ json: answers[path] ?? {} })
  })
}

// Announced again means a new element: one that stayed on the page with the same words says nothing the second time.
async function announcedEachTime(page: Page, message: string, submit: () => Promise<void>) {
  const alert = page.getByRole('alert').filter({ hasText: message })
  await submit()
  await expect(alert).toBeVisible()
  await expect(page.locator('[role=alert]')).toHaveCount(1)
  await alert.evaluate((el) => el.setAttribute('data-first', ''))
  await submit()
  await expect(page.locator('[role=alert][data-first]')).toHaveCount(0)
  await expect(alert).toBeVisible()
}

test('a refused login is announced as an alert, each time', async ({ page }) => {
  await page.route('**/api/health', (r) => r.fulfill({ json: { ok: true, mail: false, photos: false, invite: false } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { signedIn: false } }))
  await page.route('**/api/auth/login', (r) => r.fulfill({ status: 401, json: { error: 'Courriel ou mot de passe incorrect.' } }))
  await page.goto('/')
  await page.getByLabel('Courriel').fill('m@example.com')
  await page.getByLabel('Mot de passe').fill('pas-le-bon')
  await announcedEachTime(page, 'Courriel ou mot de passe incorrect.', () => page.getByRole('button', { name: 'Entrer', exact: true }).click())
})

test('a refused rencontre is announced as an alert, each time, by the server or by the form itself', async ({ page }) => {
  await host(page, { encounters: 'Impossible pour l’instant.' })
  await page.goto('/rencontres/nouvelle')
  await page.getByRole('checkbox', { name: /Léa/ }).check()
  await page.getByRole('button', { name: 'Dimanche 10 h' }).click()
  const send = () => page.getByRole('button', { name: 'Inviter', exact: true }).click()
  await announcedEachTime(page, 'Impossible pour l’instant.', send)
  await page.getByText('Plus d’options').click()
  await page.getByLabel('Jusqu’à (facultatif)').fill('09:00')
  await announcedEachTime(page, 'La fin doit venir après le début, le même jour.', send)
})

test('one failure on the account page is one alert, even once both sections that can show it were opened', async ({ page }) => {
  await host(page, { profile: 'Nom refusé.' })
  await page.goto('/compte?tab=data')
  await expect(page.locator('#sec-data')).toHaveAttribute('open', '')
  await page.locator('#sec-profile > summary').click()
  await page.locator('input[name=displayName]').fill('Marco')
  await expect(page.getByRole('alert').filter({ hasText: 'Nom refusé.' })).toBeVisible()
  await expect(page.locator('[role=alert]')).toHaveCount(1)
})

test('every public screen has a main region and a skip link', async ({ page }) => {
  await page.route('**/api/health', (r) => r.fulfill({ json: { ok: true, mail: false, photos: false, invite: false } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { signedIn: false } }))
  for (const path of ['/', '/confidentialite', '/oubli']) {
    await page.goto(path)
    await expect(page.getByRole('main'), path).toHaveCount(1)
    await expect(page.getByRole('link', { name: 'Aller au contenu' }), path).toHaveCount(1)
  }
})
