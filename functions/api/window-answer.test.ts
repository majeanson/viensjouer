// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { realDb } from '../_lib/testDb'
import { onRequestPost } from './w/[token]'

// 2100-01-01 02:00 UTC: still 31 December in the host's Toronto, so the body proves whose clock is used.
const START = Date.UTC(2100, 0, 1, 2) / 1000

// One window offered to two families by a household of two parents, one reading French and one English.
function seed(starts = START) {
  const r = realDb()
  r.db.exec(`INSERT INTO households (id, name, tz, created_at, updated_at) VALUES ('h1', 'Host', 'America/Toronto', 1, 1), ('h2', 'Other', 'America/Toronto', 1, 1)`)
  r.db.exec(`INSERT INTO parents (email, household_id, display_name, password_hash, lang, created_at) VALUES ('marc@x.org', 'h1', 'Marc', 'x', 'fr', 1), ('mary@x.org', 'h1', 'Mary', 'x', 'en', 2), ('other@x.org', 'h2', 'Other', 'x', 'fr', 1)`)
  r.db.exec(`INSERT INTO children (id, household_id, first_name, created_at, updated_at) VALUES ('c1', 'h1', 'Noé', 1, 1)`)
  r.db.exec(`INSERT INTO friend_families (id, household_id, parent_name, child_first_name, created_at, updated_at) VALUES ('f1', 'h1', 'Julie', 'Léa', 1, 1), ('f2', 'h1', 'Paul', 'Max', 1, 1)`)
  r.db.exec(`INSERT INTO open_windows (id, household_id, child_id, starts_at, ends_at, created_at) VALUES ('w1', 'h1', 'c1', ${starts}, ${starts + 7200}, 1)`)
  r.db.exec(`INSERT INTO window_targets (id, window_id, friend_family_id, token, created_at) VALUES ('t1', 'w1', 'f1', 'abcd2345', 1), ('t2', 'w1', 'f2', 'wxyz2345', 1)`)
  return r
}
async function answer(r: ReturnType<typeof seed>, token: string, body: Record<string, unknown>): Promise<Response> {
  const later: Promise<unknown>[] = []
  const request = new Request(`https://x.test/api/w/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const res = (await onRequestPost({ env: r.env, request, params: { token }, waitUntil: (p: Promise<unknown>) => void later.push(p) } as never)) as Response
  await Promise.all(later)
  return res
}
const notices = (r: ReturnType<typeof seed>) => r.db.prepare('SELECT email, kind, title, body, url FROM notifications ORDER BY url, email').all() as { email: string; kind: string; title: string; body: string; url: string }[]

describe('a family answers a « fenêtre ouverte »', () => {
  it('tells every parent of the hosting household, in their own language, without the note', async () => {
    const r = seed()
    expect((await answer(r, 'abcd2345', { reply: 'yes', note: 'secret' })).status).toBe(200)
    const got = notices(r)
    expect(got.map((n) => [n.email, n.kind, n.title, n.url])).toEqual([
      ['marc@x.org', 'answered', 'Léa : on se voit !', '/rencontres#t1'],
      ['mary@x.org', 'answered', 'Léa: let’s meet!', '/rencontres#t1'],
    ])
    expect(got[0].body).toMatch(/^Julie · .*31 décembre/)
    expect(got[1].body).toMatch(/^Julie · .*December 31/)
    expect(JSON.stringify(got)).not.toContain('secret')
  })
  it('says nothing when only the note changes', async () => {
    const r = seed()
    await answer(r, 'abcd2345', { reply: 'no' })
    expect(notices(r).map((n) => n.title)).toEqual(['Léa : pas cette fois', 'Léa: not this time'])
    r.db.exec('DELETE FROM notifications') // so the ten-minute rule is not what keeps it quiet
    await answer(r, 'abcd2345', { reply: 'no', note: 'la semaine prochaine ?' })
    expect(notices(r)).toEqual([])
    expect((r.db.prepare(`SELECT reply_note FROM window_targets WHERE id = 't1'`).get() as { reply_note: string }).reply_note).toBe('la semaine prochaine ?')
  })
  it('gives two notices when two families answer the same window', async () => {
    const r = seed()
    await answer(r, 'abcd2345', { reply: 'yes' })
    await answer(r, 'wxyz2345', { reply: 'no' })
    expect(notices(r).filter((n) => n.email === 'marc@x.org').map((n) => n.title)).toEqual(['Léa : on se voit !', 'Max : pas cette fois'])
  })
  it('refuses a passed window and sends nothing', async () => {
    const r = seed(1000)
    expect((await answer(r, 'abcd2345', { reply: 'yes' })).status).toBe(400)
    expect(notices(r)).toEqual([])
  })
})
