// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { realDb } from '../_lib/testDb'
import { sessionCookies, signInAs } from '../_lib/auth'
import { paperCode } from '../_lib/ids'
import { onRequestPost } from './windows'

// 2100-01-01 02:00 UTC: still 31 December in the host's Toronto, so the body proves whose clock is used.
const START = Date.UTC(2100, 0, 1, 2) / 1000
const DEMO = 'demo-abc@viensjouer.invalid'

// Marc (h1, Noé) has in his book: Julie, linked and reading English (fl); Paul, whose typed email is an account's (fe); Sam, with no
// account (fn); and Ana, met only through a shared circle (fc, the hidden entry). The trial household h9 is linked to Julie too.
function seed() {
  const r = realDb()
  r.db.exec(`INSERT INTO households (id, name, tz, created_at, updated_at) VALUES ('h1', 'Chez Jeanson', 'America/Toronto', 1, 1), ('h2', 'Linked', 'Europe/Paris', 1, 1), ('h3', 'ByEmail', 'Europe/Paris', 1, 1), ('h4', 'Member', 'Europe/Paris', 1, 1), ('h9', 'Trial', 'America/Toronto', 1, 1)`)
  r.db.exec(`INSERT INTO parents (email, household_id, display_name, password_hash, lang, created_at) VALUES ('marc@x.org', 'h1', 'Marc Jeanson', 'x', 'fr', 1), ('julie@x.org', 'h2', 'Julie Roy', 'x', 'en', 1), ('paul@x.org', 'h3', 'Paul', 'x', 'fr', 1), ('ana@x.org', 'h4', 'Ana Silva', 'x', 'fr', 1), ('${DEMO}', 'h9', 'Essai', 'x', 'fr', 1)`)
  r.db.exec(`INSERT INTO children (id, household_id, first_name, created_at, updated_at) VALUES ('c1', 'h1', 'Noé', 1, 1), ('c4', 'h4', 'Mia', 1, 1), ('c9', 'h9', 'Zoé', 1, 1)`)
  r.db.exec(`INSERT INTO friend_families (id, household_id, parent_name, child_first_name, email, linked_household_id, created_at, updated_at) VALUES ('fl', 'h1', 'Julie', 'Léa', 'other@x.org', 'h2', 1, 1), ('fe', 'h1', 'Paul', 'Max', 'Paul@X.org', NULL, 1, 1), ('fn', 'h1', 'Sam', 'Eli', 'nobody@x.org', NULL, 1, 1), ('f9', 'h9', 'Julie', 'Léa', NULL, 'h2', 1, 1)`)
  r.db.exec(`INSERT INTO shared_circles (id, name, created_by, created_at, updated_at) VALUES ('s1', 'Les amis du parc', 'h1', 1, 1)`)
  r.db.exec(`INSERT INTO shared_circle_members (circle_id, household_id, child_id, joined_at) VALUES ('s1', 'h1', 'c1', 1), ('s1', 'h4', 'c4', 1)`)
  r.db.exec(`INSERT INTO friend_families (id, household_id, parent_name, child_first_name, shared_circle_id, member_household_id, member_child_id, created_at, updated_at) VALUES ('fc', 'h1', 'Ana', 'Mia', 's1', 'h4', 'c4', 1, 1)`)
  return { ...r, env: { ...r.env, SESSION_SECRET: 'a-test-secret-of-at-least-32-characters-long' } as typeof r.env }
}
type S = ReturnType<typeof seed>
async function offer(s: S, families: string[], email = 'marc@x.org', childId = 'c1'): Promise<Response> {
  const { session, csrf } = await signInAs(s.env, email)
  const cookie = sessionCookies(session, csrf).map((c) => c.split(';')[0]).join('; ')
  const request = new Request('https://x.test/api/windows', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ childId, startsAt: START, endsAt: START + 7200, note: 'secret, 12 rue des Pins', families }) })
  return (onRequestPost as unknown as (c: unknown) => Promise<Response>)({ env: s.env, request, params: {}, waitUntil: () => {} })
}
const notices = (s: S) => s.db.prepare('SELECT email, kind, title, body, url FROM notifications ORDER BY email').all() as { email: string; kind: string; title: string; body: string; url: string }[]
const linkOf = (s: S, family: string) => `/w/${paperCode((s.db.prepare('SELECT token FROM window_targets WHERE friend_family_id = ?').get(family) as { token: string }).token)}`
const targets = (s: S) => (s.db.prepare('SELECT COUNT(*) AS n FROM window_targets t JOIN open_windows w ON w.id = t.window_id').get() as { n: number }).n

describe('a host offers a « fenêtre ouverte »', () => {
  it('tells the linked and the same-email accounts once each, in their language and on the host’s clock; no account, no notice', async () => {
    const s = seed()
    expect((await offer(s, ['fl', 'fe', 'fn'])).status).toBe(201)
    const got = notices(s)
    expect(got.map((n) => [n.email, n.kind, n.title, n.url])).toEqual([
      ['julie@x.org', 'invited', 'Noé is free, and Léa?', linkOf(s, 'fl')],
      ['paul@x.org', 'invited', 'Noé est libre, et Max ?', linkOf(s, 'fe')],
    ])
    expect(got[0].body).toContain('December 31')
    expect(got[1].body).toContain('31 décembre')
    expect(targets(s)).toBe(3)
  })
  it('gives a shared-circle member first names only, and never the note', async () => {
    const s = seed()
    expect((await offer(s, ['fc'])).status).toBe(201)
    const got = notices(s)
    expect(got.map((n) => [n.email, n.title, n.url])).toEqual([['ana@x.org', 'Noé est libre, et Mia ?', linkOf(s, 'fc')]])
    expect(`${got[0].title} ${got[0].body}`).not.toMatch(/Marc|Jeanson|Silva|@|secret|rue des Pins/)
  })
  it('says nothing from a trial account', async () => {
    const s = seed()
    expect((await offer(s, ['f9'], DEMO, 'c9')).status).toBe(201)
    expect(targets(s)).toBe(1)
    expect(notices(s)).toEqual([])
  })
  it.each(['INSERT INTO notifications', 'SELECT tz FROM households'])('still creates the window when the notice fails (%s)', async (broken) => {
    const s = seed()
    const prepare = s.env.DB.prepare.bind(s.env.DB)
    let hit = 0
    s.env.DB.prepare = (sql: string) => {
      if (!sql.startsWith(broken)) return prepare(sql)
      hit++
      throw new Error('planted')
    }
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await offer(s, ['fl'])).status).toBe(201)
    log.mockRestore()
    expect(hit).toBe(1)
    expect(targets(s)).toBe(1)
    expect(notices(s)).toEqual([])
  })
})
