// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { realDb } from '../functions/_lib/testDb'
import { whenLong } from '../functions/_lib/ids'
import { previewFor } from './preview'

// The card a messaging app unfurls. It goes through the same door as the page (a miss is counted), and a window that
// has ended, like a long-past invitation, shows the plain card.
const START = Math.floor(Date.now() / 1000) + 86_400
function seed(windowEnds = START + 7200) {
  const { db, env } = realDb()
  db.exec(`INSERT INTO households (id, name, tz, created_at, updated_at) VALUES ('h1', 'H', 'America/Toronto', 1, 1)`)
  db.exec(`INSERT INTO parents (email, household_id, display_name, password_hash, created_at) VALUES ('a@b.c', 'h1', 'Marie Tremblay', 'x', 1)`)
  db.exec(`INSERT INTO children (id, household_id, first_name, created_at, updated_at) VALUES ('c1', 'h1', 'Noé', 1, 1)`)
  db.exec(`INSERT INTO friend_families (id, household_id, parent_name, child_first_name, created_at, updated_at) VALUES ('f1', 'h1', 'Paul Gagnon', 'Léa', 1, 1)`)
  db.exec(`INSERT INTO open_windows (id, household_id, child_id, starts_at, ends_at, note, created_at) VALUES ('w1', 'h1', 'c1', ${START}, ${windowEnds}, 'Au parc Lafontaine', 1)`)
  db.exec(`INSERT INTO window_targets (id, window_id, friend_family_id, token, created_at) VALUES ('t1', 'w1', 'f1', 'wxyz2345', 1)`)
  db.exec(`INSERT INTO encounters (id, household_id, child_id, kind, title, starts_at, created_at, updated_at) VALUES ('e1', 'h1', 'c1', 'park', 'Glissades', ${START}, 1, 1)`)
  db.exec(`INSERT INTO invitations (id, encounter_id, friend_family_id, token, created_at, updated_at) VALUES ('i1', 'e1', 'f1', 'abcd2345', 1, 1)`)
  return { db, env }
}
const req = (path: string, lang?: string) =>
  new Request(`https://x.test/${path}`, { headers: { accept: 'text/html', ...(lang ? { 'accept-language': lang } : {}) } })

describe('previewFor, a window link', () => {
  it('says who is free, when and the note, in French by default', async () => {
    const { env } = seed()
    const p = await previewFor(req('w/wxyz-2345'), env, 'w/wxyz-2345')
    expect(p).toEqual({
      title: 'Noé est libre, et Léa ?',
      description: `${whenLong(START, 'fr', 'America/Toronto')} · Au parc Lafontaine. Réponds d’un toucher, sans compte.`,
      image: 'https://x.test/og-image.png',
      url: 'https://x.test/w/wxyz-2345',
    })
    expect(JSON.stringify(p)).not.toMatch(/Marie|Paul|Gagnon|Tremblay|@/)
  })
  it('speaks English when the browser asks for it', async () => {
    const { env } = seed()
    const p = await previewFor(req('w/wxyz2345', 'en-CA,en;q=0.9'), env, 'w/wxyz2345')
    expect(p?.title).toBe('Noé is free, and Léa?')
    expect(p?.description).toBe(`${whenLong(START, 'en', 'America/Toronto')} · Au parc Lafontaine. Answer with one tap, no account.`)
  })
  it('shows the plain card once the window has ended', async () => {
    const { env } = seed(Math.floor(Date.now() / 1000) - 60)
    expect(await previewFor(req('w/wxyz2345'), env, 'w/wxyz2345')).toBeNull()
  })
  it('counts an unknown code as a miss', async () => {
    const { db, env } = seed()
    expect(await previewFor(req('w/zzzz9999'), env, 'w/zzzz9999')).toBeNull()
    expect((db.prepare('SELECT SUM(n) AS n FROM code_misses').get() as { n: number }).n).toBe(1)
  })
})

describe('previewFor, an invitation link', () => {
  it('still carries its own card', async () => {
    const { env } = seed()
    const p = await previewFor(req('r/abcd2345'), env, 'r/abcd2345')
    expect(p?.title).toBe('Noé invite Léa')
    expect(p?.url).toBe('https://x.test/abcd-2345')
  })
})
