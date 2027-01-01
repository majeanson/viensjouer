// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { realDb } from '../_lib/testDb'
import { sessionCookies, signInAs } from '../_lib/auth'
import { nowSec } from '../_lib/ids'
import * as encounters from './encounters'
import * as ics from './r/ics'

const DEMO = 'demo-abc@viensjouer.invalid'

// Marc hosts (h1); Julie (said nothing yet) and Paul (said no) each have an account; h4 is a sandbox with Julie in its book.
function seed(e: { startsAt?: number; endsAt?: number | null; status?: string } = {}) {
  const r = realDb()
  const starts = e.startsAt ?? nowSec() + 2 * 86_400
  r.db.exec(`INSERT INTO households (id, name, tz, created_at, updated_at) VALUES ('h1', 'Host', 'America/Toronto', 1, 1), ('h2', 'Julie', 'America/Toronto', 1, 1), ('h3', 'Paul', 'America/Toronto', 1, 1), ('h4', 'Essai', 'America/Toronto', 1, 1)`)
  r.db.exec(`INSERT INTO parents (email, household_id, display_name, password_hash, lang, created_at) VALUES ('marc@x.org', 'h1', 'Marc', 'x', 'fr', 1), ('julie@x.org', 'h2', 'Julie', 'x', 'fr', 1), ('paul@x.org', 'h3', 'Paul', 'x', 'fr', 1), ('${DEMO}', 'h4', 'Camille', 'x', 'fr', 1)`)
  r.db.exec(`INSERT INTO children (id, household_id, first_name, created_at, updated_at) VALUES ('c1', 'h1', 'Noé', 1, 1), ('c4', 'h4', 'Noé', 1, 1)`)
  r.db.exec(`INSERT INTO friend_families (id, household_id, parent_name, child_first_name, email, created_at, updated_at) VALUES ('fj', 'h1', 'Julie', 'Léa', 'julie@x.org', 1, 1), ('fp', 'h1', 'Paul', 'Max', 'paul@x.org', 1, 1), ('fd', 'h4', 'Julie', 'Léa', 'julie@x.org', 1, 1)`)
  const enc = r.db.prepare(`INSERT INTO encounters (id, household_id, child_id, kind, title, starts_at, ends_at, place, address, note, status, created_at, updated_at) VALUES (?, ?, ?, 'home', 'Chez Noé', ?, ?, 'Chez nous', '12 rue des Érables', 'Le code est 4321', ?, 1, 1)`)
  enc.run('e1', 'h1', 'c1', starts, e.endsAt ?? null, e.status ?? 'confirmed')
  enc.run('e4', 'h4', 'c4', starts, e.endsAt ?? null, e.status ?? 'confirmed')
  r.db.exec(`INSERT INTO invitations (id, encounter_id, friend_family_id, token, reply, created_at, updated_at) VALUES ('ij', 'e1', 'fj', 'linkd234', 'yes', 1, 1), ('ip', 'e1', 'fp', 'email234', 'no', 1, 1), ('id', 'e4', 'fd', 'demod234', NULL, 1, 1)`)
  const env = { ...r.env, SESSION_SECRET: 'a-test-secret-of-at-least-32-characters-long' } as typeof r.env
  const notes = () => (r.db.prepare('SELECT email, kind, title, url FROM notifications ORDER BY email').all() as { email: string; kind: string; title: string; url: string }[]).map((n) => ({ ...n }))
  const misses = () => (r.db.prepare('SELECT COALESCE(SUM(n), 0) AS n FROM code_misses').get() as { n: number }).n
  return { ...r, env, notes, misses }
}
type Seeded = ReturnType<typeof seed>

async function remove(s: Seeded, email: string, id: string) {
  const { session, csrf } = await signInAs(s.env, email)
  const cookie = sessionCookies(session, csrf).map((c) => c.split(';')[0]).join('; ')
  const request = new Request('https://x.test/api/encounters', { method: 'DELETE', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ id }) })
  return (encounters.onRequestDelete as unknown as (c: unknown) => Promise<Response>)({ env: s.env, request, params: {}, waitUntil: () => {} })
}
const calendar = (s: Seeded, token: string) => (ics.onRequestGet as unknown as (c: unknown) => Promise<Response>)({ env: s.env, request: new Request(`https://x.test/api/r/${token}/ics?s=1`), params: { token }, waitUntil: () => {} })
const field = (body: string, key: string) => body.replace(/\r\n /g, '').split('\r\n').find((l) => l.startsWith(key + ':'))?.slice(key.length + 1)

describe('deleting a rencontre tells the invited families', () => {
  it('an upcoming one gives the invited account one « Annulée », and nothing to the family that said no', async () => {
    const s = seed()
    expect((await remove(s, 'marc@x.org', 'e1')).status).toBe(200)
    expect(s.notes()).toEqual([{ email: 'julie@x.org', kind: 'cancelled', title: 'Annulée : Chez Noé', url: '/link-d234' }])
    expect((await remove(s, 'marc@x.org', 'e1')).status).toBe(404) // already gone: no second notice
    expect(s.notes()).toHaveLength(1)
  })
  it('one that is under way still counts, with or without an end', async () => {
    for (const e of [{ startsAt: nowSec() - 3 * 3600, endsAt: nowSec() + 3600 }, { startsAt: nowSec() - 3600 }]) {
      const s = seed(e)
      await remove(s, 'marc@x.org', 'e1')
      expect(s.notes().map((n) => n.kind)).toEqual(['cancelled'])
    }
  })
  it('a past one, an already cancelled one and a sandbox’s tell nobody', async () => {
    for (const [e, email, id] of [
      [{ startsAt: nowSec() - 86_400 }, 'marc@x.org', 'e1'],
      [{ startsAt: nowSec() - 7200, endsAt: nowSec() - 3600 }, 'marc@x.org', 'e1'],
      [{ status: 'cancelled' }, 'marc@x.org', 'e1'],
      [{}, DEMO, 'e4'],
    ] as const) {
      const s = seed(e)
      expect((await remove(s, email, id)).status).toBe(200)
      expect(s.notes()).toEqual([])
    }
  })
  it('another household can neither delete it nor set off a notice', async () => {
    const s = seed()
    expect((await remove(s, 'julie@x.org', 'e1')).status).toBe(404)
    expect(s.notes()).toEqual([])
    expect({ ...(s.db.prepare("SELECT status, deleted_at FROM encounters WHERE id = 'e1'").get() as object) }).toEqual({ status: 'confirmed', deleted_at: null })
  })
})

describe('a subscribed calendar after the delete', () => {
  it('gets the same event as CANCELLED with a higher SEQUENCE, no address, no note, and no wrong guess', async () => {
    const s = seed()
    const before = await (await calendar(s, 'linkd234')).text()
    expect(before).toContain('12 rue des Érables') // Julie said yes
    await remove(s, 'marc@x.org', 'e1')
    const res = await calendar(s, 'linkd234')
    expect(res.status).toBe(200)
    const after = await res.text()
    expect(field(after, 'STATUS')).toBe('CANCELLED')
    expect(field(after, 'UID')).toBe(field(before, 'UID'))
    expect(Number(field(after, 'SEQUENCE'))).toBeGreaterThan(Number(field(before, 'SEQUENCE')))
    expect(after.replace(/\r\n /g, '')).not.toMatch(/rue des Érables|4321/)
    expect(s.misses()).toBe(0)
  })
  it('an unknown code, or one whose rencontre was purged, is still a counted miss', async () => {
    const s = seed()
    expect((await calendar(s, 'zzzzz234')).status).toBe(404)
    expect(s.misses()).toBe(1)
    await remove(s, 'marc@x.org', 'e1')
    s.db.exec("DELETE FROM invitations WHERE encounter_id = 'e1'; DELETE FROM encounters WHERE id = 'e1'")
    expect((await calendar(s, 'linkd234')).status).toBe(404)
    expect(s.misses()).toBe(2)
  })
})
