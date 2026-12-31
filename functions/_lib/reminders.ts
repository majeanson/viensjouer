// The ONE reminder — the hourly cron (worker/index.ts `scheduled`). An invited parent
// ticked « me rappeler la veille » on the reply page; that set `remind_at` on their
// invitation. Every hour: the due ones that have not gone out, whose rencontre is still
// ahead and not cancelled, get one email; `reminded_at` is stamped first so a slow send
// can never double up. Mail unwired → the cron does nothing, loudly in the log once.
import type { Env } from './env'
import { mailEnabled, sendMail } from './mail'
import { mailRoom, recordMail } from './mailBudget'
import { mailLang } from './lang'
import { hostReminderMail, reminderMail, withUnsubscribe } from './mailCopy'
import { nowSec, paperCode, whenLong } from './ids'
import { reminderDay } from './reminderDay'
import { accountsOfFamily, parentsOf } from './notify'
import { notifyReminder } from './notifyEvents'
import { FAMILY_ACCOUNT, FAMILY_EMAIL } from './sharedCircles'

interface Due {
  id: string
  household_id: string
  token: string
  email: string | null
  parent_name: string
  title: string
  starts_at: number
  place: string | null
  tz: string
  host_child: string
  lang: string | null
  linked_household_id: string | null
}

export const REMIND_LEAD_SEC = 24 * 3600

// Nobody wants a reminder at midnight, with a toddler finally asleep. Between 21 h and 7 h in the host household's own
// time zone the hourly cron holds both kinds back (unstamped, so the first run after 7 h picks them up). A rencontre
// that starts before then simply gets none: a 6 h start is not worth a 3 h buzz.
export const QUIET_FROM = 21
export const QUIET_UNTIL = 7
export function inQuietHours(nowSecs: number, tz: string): boolean {
  let hour: number
  try {
    hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: tz }).format(new Date(nowSecs * 1000)))
  } catch {
    return false // an unknown zone must not silence reminders for good
  }
  return hour >= QUIET_FROM || hour < QUIET_UNTIL
}

// Reminders count against the household's daily mail budget like every other email (Resend's free tier is 100 a day for
// the whole app). A household with no room left is skipped UNSTAMPED, so the reminder goes out on a later run while the
// rencontre is still ahead. Room is read once per household per run, then spent locally.
async function roomFor(env: Env, rooms: Map<string, number>, householdId: string): Promise<number> {
  let n = rooms.get(householdId)
  if (n === undefined) {
    n = await mailRoom(env, householdId)
    rooms.set(householdId, n)
  }
  return n
}

export async function sendDueReminders(env: Env, origin: string): Promise<number> {
  if (!mailEnabled(env)) {
    console.warn('[reminders] mail not wired; nothing sent')
    return 0
  }
  const now = nowSec()
  const { results } = await env.DB.prepare(
    `SELECT i.id, e.household_id, i.token, ${FAMILY_EMAIL} AS email, f.lang, ${FAMILY_ACCOUNT} AS linked_household_id, f.parent_name, e.title, e.starts_at, e.place, h.tz, c.first_name || COALESCE(' & ' || (SELECT first_name FROM children WHERE id = e.co_child_id), '') AS host_child
       FROM invitations i
       JOIN encounters e ON e.id = i.encounter_id
       JOIN friend_families f ON f.id = i.friend_family_id
       JOIN households h ON h.id = e.household_id
       JOIN children c ON c.id = e.child_id
      WHERE i.remind_at IS NOT NULL AND i.remind_at <= ? AND i.reminded_at IS NULL
        AND f.deleted_at IS NULL AND f.mail_stopped_at IS NULL AND f.email_bounced_at IS NULL AND (i.reply IS NULL OR i.reply != 'no')
        AND e.deleted_at IS NULL AND e.status NOT IN ('cancelled', 'postponed') AND e.starts_at > ?
      LIMIT 100`,
  )
    .bind(now, now)
    .all<Due>()
  let sent = 0
  const rooms = new Map<string, number>()
  for (const d of results) {
    if (inQuietHours(now, d.tz)) continue
    if ((await roomFor(env, rooms, d.household_id)) < 1) continue
    // Stamp first: a crash between the stamp and the send loses one reminder, the other
    // order sends it every hour until the cron dies.
    const stamped = await env.DB.prepare('UPDATE invitations SET reminded_at = ? WHERE id = ? AND reminded_at IS NULL').bind(now, d.id).run()
    if (!stamped.meta.changes || !d.email) continue
    const lang = mailLang(d.lang)
    const when = whenLong(d.starts_at, lang, d.tz)
    const link = `${origin}/${paperCode(d.token)}`
    try {
      await sendMail(env, { to: d.email, ...withUnsubscribe(lang, origin, d.token, reminderMail(lang, { parent: d.parent_name, day: reminderDay(now, d.starts_at, d.tz), title: d.title, hostChild: d.host_child, when, place: d.place, link })) })
      sent++
      rooms.set(d.household_id, (rooms.get(d.household_id) ?? 1) - 1)
      await recordMail(env, d.household_id)
      // The same reminder as a notification, for a family that has an account.
      await notifyReminder(env, await accountsOfFamily(env, { linked_household_id: d.linked_household_id, email: d.email }, d.household_id), `/${paperCode(d.token)}`, { title: d.title, startsAt: d.starts_at, place: d.place, tz: d.tz }, now)
    } catch (err) {
      console.error('[reminders] send', d.id, err)
    }
  }
  return sent
}

interface HostDue {
  id: string
  household_id: string
  email: string
  lang: string | null
  display_name: string
  title: string
  starts_at: number
  place: string | null
  tz: string
  host_child: string
}

// The host's own reminder, only for a parent who turned it on (parents.remind_host). One email per rencontre, once it
// is under a day away: when, where, who said yes. Stamped first, like the others, so it can never go out twice.
export async function sendHostReminders(env: Env, origin: string): Promise<number> {
  if (!mailEnabled(env)) return 0
  const now = nowSec()
  const { results } = await env.DB.prepare(
    `SELECT e.id, e.household_id, p.email, p.lang, p.display_name, e.title, e.starts_at, e.place, h.tz, c.first_name || COALESCE(' & ' || (SELECT first_name FROM children WHERE id = e.co_child_id), '') AS host_child
       FROM encounters e
       JOIN households h ON h.id = e.household_id
       JOIN children c ON c.id = e.child_id
       JOIN parents p ON p.household_id = e.household_id AND p.remind_host = 1
      WHERE e.host_reminded_at IS NULL AND e.deleted_at IS NULL AND e.status NOT IN ('cancelled', 'postponed')
        AND e.starts_at > ? AND e.starts_at <= ?
      LIMIT 100`,
  )
    .bind(now, now + REMIND_LEAD_SEC)
    .all<HostDue>()
  let sent = 0
  const stamped = new Set<string>()
  const rooms = new Map<string, number>()
  for (const d of results) {
    if (inQuietHours(now, d.tz)) continue
    if ((await roomFor(env, rooms, d.household_id)) < 1) continue
    if (!stamped.has(d.id)) {
      const r = await env.DB.prepare('UPDATE encounters SET host_reminded_at = ? WHERE id = ? AND host_reminded_at IS NULL').bind(now, d.id).run()
      if (!r.meta.changes) continue
      stamped.add(d.id)
    }
    const { results: yes } = await env.DB.prepare(
      `SELECT f.child_first_name FROM invitations i JOIN friend_families f ON f.id = i.friend_family_id WHERE i.encounter_id = ? AND i.reply = 'yes' ORDER BY f.child_first_name`,
    )
      .bind(d.id)
      .all<{ child_first_name: string }>()
    const lang = mailLang(d.lang)
    const when = whenLong(d.starts_at, lang, d.tz)
    const link = `${origin}/rencontres/${d.id}`
    try {
      await sendMail(env, { to: d.email, ...hostReminderMail(lang, { name: d.display_name, day: reminderDay(now, d.starts_at, d.tz), title: d.title, hostChild: d.host_child, when, place: d.place, who: yes.map((y) => y.child_first_name), link }) })
      sent++
      rooms.set(d.household_id, (rooms.get(d.household_id) ?? 1) - 1)
      await recordMail(env, d.household_id)
      await notifyReminder(env, (await parentsOf(env, d.household_id)).filter((r) => r.email === d.email), `/rencontres/${d.id}`, { title: d.title, startsAt: d.starts_at, place: d.place, tz: d.tz }, now)
    } catch (err) {
      console.error('[reminders] host send', d.id, err)
    }
  }
  return sent
}
