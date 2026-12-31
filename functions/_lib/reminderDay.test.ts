// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { realDb } from './testDb'
import { sessionCookies, signInAs } from './auth'
import { reminderDay } from './reminderDay'
import { sendDueReminders, sendHostReminders } from './reminders'
import { onRequestPatch } from '../api/encounters'

// Which day a reminder's subject names, and the host's reminder following a moved rencontre. Real SQL, fixed clock.
const at = (iso: string) => Date.parse(iso) / 1000
const setNow = (iso: string) => vi.setSystemTime(new Date(iso))
const HOST = 'host@example.com'
let subjects: string[] = []

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  subjects = []
  vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => {
    subjects.push((JSON.parse(init.body) as { subject: string }).subject)
    return new Response('{"id":"x"}', { status: 200 })
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function seed(starts: string[], { tz = 'America/Toronto', lang = 'fr' } = {}) {
  const { db, env } = realDb()
  db.prepare(`INSERT INTO households (id, name, tz, created_at, updated_at) VALUES ('h1', 'H', ?, 1, 1)`).run(tz)
  db.prepare(`INSERT INTO parents (email, household_id, display_name, password_hash, lang, remind_host, created_at) VALUES (?, 'h1', 'Marc', 'x', ?, 1, 1)`).run(HOST, lang)
  db.exec(`INSERT INTO children (id, household_id, first_name, created_at, updated_at) VALUES ('c1', 'h1', 'Noé', 1, 1)`)
  db.prepare(`INSERT INTO friend_families (id, household_id, parent_name, child_first_name, email, lang, created_at, updated_at) VALUES ('f1', 'h1', 'Julie', 'Léa', 'guest@example.com', ?, 1, 1)`).run(lang)
  starts.forEach((s, i) => db.prepare(`INSERT INTO encounters (id, household_id, child_id, kind, title, starts_at, series_id, created_at, updated_at) VALUES (?, 'h1', 'c1', 'park', 'Au parc', ?, ?, 1, 1)`).run(`e${i + 1}`, at(s), starts.length > 1 ? 's1' : null))
  db.exec(`INSERT INTO invitations (id, encounter_id, friend_family_id, token, reply, remind_at, created_at, updated_at) VALUES ('i1', 'e1', 'f1', 'tok-1', 'yes', 1, 1, 1)`)
  return { db, env: { ...env, SESSION_SECRET: 'a-test-secret-of-at-least-32-characters-long', RESEND_API_KEY: 'k', MAIL_FROM: 'a@b.c' } as typeof env }
}
type S = ReturnType<typeof seed>
const guest = (s: S) => sendDueReminders(s.env, 'https://x.test')
const host = (s: S) => sendHostReminders(s.env, 'https://x.test')
async function patch(s: S, body: Record<string, unknown>) {
  const { session, csrf } = await signInAs(s.env, HOST)
  const cookie = sessionCookies(session, csrf).map((c) => c.split(';')[0]).join('; ')
  const request = new Request('https://x.test/api/encounters', { method: 'PATCH', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const res = await (onRequestPatch as unknown as (c: unknown) => Promise<Response>)({ env: s.env, request, params: {}, waitUntil: () => {} })
  expect(res.status).toBe(200)
}

describe('reminderDay', () => {
  const day = (now: string, start: string, tz = 'America/Toronto') => reminderDay(at(now), at(start), tz)
  it('compares calendar days, not hours', () => {
    expect(day('2027-01-16T07:00:00-05:00', '2027-01-16T23:59:00-05:00')).toBe('today')
    expect(day('2027-01-16T20:59:00-05:00', '2027-01-17T00:00:00-05:00')).toBe('tomorrow')
    expect(day('2027-01-16T10:00:00-05:00', '2027-01-18T09:00:00-05:00')).toBe('soon')
  })
  it('crosses a year and a leap day', () => {
    expect(day('2026-12-31T10:00:00-05:00', '2027-01-01T09:00:00-05:00')).toBe('tomorrow')
    expect(day('2028-02-28T10:00:00-05:00', '2028-02-29T09:00:00-05:00')).toBe('tomorrow')
    expect(day('2028-02-28T10:00:00-05:00', '2028-03-01T09:00:00-05:00')).toBe('soon')
  })
  it('says « soon » when the 23-hour day of a clock change puts the start two dates away', () => {
    expect(day('2027-03-13T23:30:00-05:00', '2027-03-15T00:30:00-04:00')).toBe('soon') // exactly 24 h
    expect(day('2027-03-13T10:00:00-05:00', '2027-03-14T10:00:00-04:00')).toBe('tomorrow')
  })
  it('reads the days in the zone it is given', () => {
    expect(day('2027-01-16T23:00:00Z', '2027-01-17T06:00:00Z', 'Asia/Tokyo')).toBe('today')
    expect(day('2027-01-16T23:00:00Z', '2027-01-17T06:00:00Z', 'America/Toronto')).toBe('tomorrow')
  })
  it('does not throw on an unknown zone', () => {
    expect(day('2027-01-16T10:00:00-05:00', '2027-01-16T15:00:00-05:00', 'Mars/Olympus')).toBe('soon')
  })
})

describe('the day in a reminder’s subject', () => {
  const cases = [
    { name: 'the same day, French', start: '2027-01-16T15:00:00-05:00', lang: 'fr', subject: 'Aujourd’hui : Au parc' },
    { name: 'the same day, English', start: '2027-01-16T15:00:00-05:00', lang: 'en', subject: 'Today: Au parc' },
    { name: 'the next day, French', start: '2027-01-17T09:00:00-05:00', lang: 'fr', subject: 'Demain : Au parc' },
    { name: 'the next day, English', start: '2027-01-17T09:00:00-05:00', lang: 'en', subject: 'Tomorrow: Au parc' },
  ]
  for (const c of cases) {
    it(`${c.name}: guest and host`, async () => {
      setNow('2027-01-16T10:00:00-05:00')
      const s = seed([c.start], { lang: c.lang })
      expect(await guest(s)).toBe(1)
      expect(await host(s)).toBe(1)
      expect(subjects).toEqual([c.subject, c.subject])
    })
  }

  it('is the household’s day, not Toronto’s or UTC’s', async () => {
    // 8 h to 15 h on the 17th in Tokyo; in Toronto and in UTC, midnight falls between the two.
    setNow('2027-01-17T08:00:00+09:00')
    const today = seed(['2027-01-17T15:00:00+09:00'], { tz: 'Asia/Tokyo' })
    await guest(today)
    await host(today)
    expect(subjects).toEqual(['Aujourd’hui : Au parc', 'Aujourd’hui : Au parc'])
    // 19 h to 1 h crosses midnight in Tokyo; in Toronto and in UTC it is one single day.
    subjects = []
    setNow('2027-01-16T19:00:00+09:00')
    const tomorrow = seed(['2027-01-17T01:00:00+09:00'], { tz: 'Asia/Tokyo' })
    await guest(tomorrow)
    await host(tomorrow)
    expect(subjects).toEqual(['Demain : Au parc', 'Demain : Au parc'])
  })
})

describe('the host’s reminder after an edit', () => {
  it('goes out again, once, for the new date', async () => {
    setNow('2027-01-16T10:00:00-05:00')
    const s = seed(['2027-01-16T15:00:00-05:00'])
    expect(await host(s)).toBe(1)
    expect(await host(s)).toBe(0)
    await patch(s, { id: 'e1', startsAt: at('2027-01-20T15:00:00-05:00') })
    expect(await host(s)).toBe(0) // four days ahead: not yet
    setNow('2027-01-19T16:00:00-05:00')
    expect(await host(s)).toBe(1)
    expect(await host(s)).toBe(0)
  })

  it('goes out again when a postponed rencontre gets its new date, not before', async () => {
    setNow('2027-01-16T10:00:00-05:00')
    const s = seed(['2027-01-16T15:00:00-05:00'])
    expect(await host(s)).toBe(1)
    await patch(s, { id: 'e1', status: 'postponed' })
    expect(await host(s)).toBe(0)
    await patch(s, { id: 'e1', startsAt: at('2027-01-17T09:00:00-05:00') })
    expect(await host(s)).toBe(1)
    expect(await host(s)).toBe(0)
  })

  it('follows every occurrence moved by a whole-series edit, and leaves the earlier ones alone', async () => {
    setNow('2027-01-16T10:00:00-05:00')
    const s = seed(['2027-01-09T15:00:00-05:00', '2027-01-16T15:00:00-05:00', '2027-01-23T15:00:00-05:00'])
    s.db.exec('UPDATE encounters SET host_reminded_at = 5')
    await patch(s, { id: 'e2', series: true, startsAt: at('2027-01-16T16:00:00-05:00') })
    expect(s.db.prepare('SELECT host_reminded_at AS r FROM encounters ORDER BY id').all().map((x) => x.r)).toEqual([5, null, null])
    expect(await host(s)).toBe(1)
    setNow('2027-01-22T18:00:00-05:00')
    expect(await host(s)).toBe(1)
    expect(await host(s)).toBe(0)
  })

  it('stays sent when the edit does not change the start', async () => {
    setNow('2027-01-16T10:00:00-05:00')
    const s = seed(['2027-01-16T15:00:00-05:00'])
    expect(await host(s)).toBe(1)
    await patch(s, { id: 'e1', title: 'Au grand parc' })
    await patch(s, { id: 'e1', title: 'Au petit parc', startsAt: at('2027-01-16T15:00:00-05:00') }) // the same start, sent along
    expect(await host(s)).toBe(0)
  })
})
