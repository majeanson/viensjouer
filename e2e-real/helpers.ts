import { expect, request, type APIRequestContext, type BrowserContext } from '@playwright/test'

// Shared by the real-stack specs: a real account made through the real signup door (fake address, a mail-less local stack, nothing leaves),
// and calls to the real API with the session and CSRF cookies of that browser context.
export const PASSWORD = 'correct-horse-battery-9'
const stamp = Date.now().toString(36)
export const addressOf = (who: string, tag = '') => `${who.toLowerCase()}${tag}-${stamp}@example.test`

// The doors with no session (login, signup, forgot, join, the reply and window links, the calendar feed, the password and erase doors)
// share production's LIMIT_IP bound: 30 a minute per address (wrangler.toml). The whole walk comes from ONE runner address, and
// features.spec alone knocks ~45 times in under a minute: on 2026-12-07 its last sign-in got a 429. So every knock on those doors
// waits its turn here, at most PACE_LIMIT in any 60 s, leaving room for what a previous spec or a page load spent unseen. Locally
// (no binding) this only slows the run; it never retries, so a real 429 still fails.
const CHARGED = /\/api\/(auth\/(login|signup|forgot|reset)|demo|join|password|household|test-mail|feed\/|r\/|w\/)/
const PACE_LIMIT = 20
const PACE_WINDOW_MS = 61_000
const knocks: number[] = []

async function waitTurn(): Promise<void> {
  for (;;) {
    const now = Date.now()
    while (knocks.length && now - knocks[0] >= PACE_WINDOW_MS) knocks.shift()
    if (knocks.length < PACE_LIMIT) {
      knocks.push(now)
      return
    }
    await new Promise((r) => setTimeout(r, PACE_WINDOW_MS - (now - knocks[0]) + 50))
  }
}

const pacedOnes = new WeakSet<APIRequestContext>()
/** Make this request context wait its turn on the rate-limited doors (idempotent). Returns it. */
export function paced(api: APIRequestContext): APIRequestContext {
  if (pacedOnes.has(api)) return api
  pacedOnes.add(api)
  const methods = ['fetch', 'get', 'post', 'put', 'patch', 'delete', 'head'] as const
  for (const m of methods) {
    const orig = (api[m] as (...a: unknown[]) => unknown).bind(api)
    ;(api as unknown as Record<string, unknown>)[m] = async (url: unknown, ...rest: unknown[]) => {
      if (typeof url === 'string' && CHARGED.test(url)) await waitTurn()
      return orig(url, ...rest)
    }
  }
  return api
}

export async function csrf(ctx: BrowserContext): Promise<string> {
  return (await ctx.cookies()).find((c) => c.name === 'vj-csrf' || c.name === 'vj_csrf')?.value ?? ''
}

export async function call<T = Record<string, unknown>>(
  ctx: BrowserContext,
  method: 'get' | 'post' | 'put' | 'patch' | 'delete',
  path: string,
  data?: unknown,
): Promise<{ status: number; body: T }> {
  const r = await paced(ctx.request).fetch(`/api/${path}`, { method, ...(data === undefined ? {} : { data }), headers: { 'x-csrf-token': await csrf(ctx) } })
  const text = await r.text()
  let body: unknown = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = { text }
  }
  return { status: r.status(), body: body as T }
}

// Against production (stranger.yml) the signup and forgot doors want a Turnstile token. The walk carries the WALK_KEY secret instead
// (functions/_lib/walk.ts, honoured for @example.test only). Unset here, the header is not sent (local: Turnstile is off anyway).
export const walkHeaders = (): Record<string, string> => (process.env.WALK_KEY ? { 'x-walk-key': process.env.WALK_KEY } : {})

// Every account the specs make, erased after each test (eraseMade) whether it passed or not: production keeps nothing of the walk.
// features.spec changes its password before erasing itself, so both are tried.
export const NEW_PASSWORD = 'another-long-password-1'
const made = new Set<string>()
export const madeAccount = (email: string): void => void made.add(email)

export async function signup(ctx: BrowserContext, who: string, tag = ''): Promise<string> {
  const email = addressOf(who, tag)
  const r = await paced(ctx.request).post('/api/auth/signup', { data: { email, password: PASSWORD, displayName: who }, headers: walkHeaders() })
  if (r.status() !== 201) {
    const why = await r.text()
    const hint = r.status() === 400 && /anti-robot/.test(why) ? ' (Turnstile refused it: set the same WALK_KEY as a GitHub Actions secret AND a Worker secret)' : ''
    expect(r.status(), `signup ${who}: ${why}${hint}`).toBe(201)
  }
  madeAccount(email)
  return email
}

export async function eraseMade(): Promise<void> {
  for (const email of [...made]) {
    made.delete(email)
    for (const password of [PASSWORD, NEW_PASSWORD]) {
      const api = paced(await request.newContext({ baseURL: process.env.REAL_URL ?? 'http://127.0.0.1:8790' }))
      try {
        if (!(await api.post('/api/auth/login', { data: { email, password } })).ok()) continue // already gone, or the other password
        const token = (await api.storageState()).cookies.find((c) => c.name === 'vj-csrf' || c.name === 'vj_csrf')?.value ?? ''
        const gone = await api.delete('/api/household', { data: { password }, headers: { 'x-csrf-token': token } })
        if (!gone.ok()) console.warn(`could not erase ${email}: ${gone.status()} ${await gone.text()}`)
        break
      } finally {
        await api.dispose()
      }
    }
  }
}

// A time ahead (or behind, with a negative number of days), at a wall-clock hour.
export const inDays = (n: number, hour = 14): number => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  d.setHours(hour, 0, 0, 0)
  return Math.floor(d.getTime() / 1000)
}

// A 1x1 PNG, the smallest picture the photo doors accept.
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

export interface Detail {
  encounter: { id: string; status: string; co_child_name?: string | null; starts_at: number }
  invitations: { id: string; token: string; friend_family_id: string; reply: string | null; reply_note: string | null; scope: string }[]
  messages: { id: string; text: string; pinned?: number | boolean }[]
  relais: { invitation_id: string; nap: string | null }[]
  souvenirs: { id: string }[]
  bring: { id: string; label: string; claimed_label: string | null }[]
  slots?: { id: string; yes: number }[]
}
