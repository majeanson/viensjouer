import { expect, request, type BrowserContext } from '@playwright/test'

// Shared by the real-stack specs: a real account made through the real signup door (fake address, a mail-less local stack, nothing leaves),
// and calls to the real API with the session and CSRF cookies of that browser context.
export const PASSWORD = 'correct-horse-battery-9'
const stamp = Date.now().toString(36)
export const addressOf = (who: string, tag = '') => `${who.toLowerCase()}${tag}-${stamp}@example.test`

export async function csrf(ctx: BrowserContext): Promise<string> {
  return (await ctx.cookies()).find((c) => c.name === 'vj-csrf' || c.name === 'vj_csrf')?.value ?? ''
}

export async function call<T = Record<string, unknown>>(ctx: BrowserContext, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, data?: unknown): Promise<{ status: number; body: T }> {
  const r = await ctx.request.fetch(`/api/${path}`, { method, ...(data === undefined ? {} : { data }), headers: { 'x-csrf-token': await csrf(ctx) } })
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
  const r = await ctx.request.post('/api/auth/signup', { data: { email, password: PASSWORD, displayName: who }, headers: walkHeaders() })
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
      const api = await request.newContext({ baseURL: process.env.REAL_URL ?? 'http://127.0.0.1:8790' })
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
