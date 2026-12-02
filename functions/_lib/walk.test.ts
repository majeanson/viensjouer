// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { realDb } from './testDb'
import { sendMail } from './mail'
import { isWalk } from './walk'
import { onRequestPost as forgot } from '../api/auth/forgot'
import { onRequestPost as signup } from '../api/auth/signup'

const KEY = 'walk-key-with-at-least-thirty-two-characters'
const turnstileOn = { TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET: 'sec' }
const req = (headers: Record<string, string> = {}) => new Request('https://x.test/api/auth/signup', { method: 'POST', headers })

describe('the production walk key', () => {
  it('is honoured only with the Worker secret, the same header, and an example.test address', () => {
    const env = { WALK_KEY: KEY } as never
    expect(isWalk(env, req({ 'x-walk-key': KEY }), 'anne-x@example.test')).toBe(true)
    expect(isWalk(env, req({ 'x-walk-key': KEY }), ' Anne-X@Example.TEST ')).toBe(true)
    expect(isWalk(env, req({ 'x-walk-key': KEY }), 'anne@gmail.com')).toBe(false) // a real address never skips the widget
    expect(isWalk(env, req({ 'x-walk-key': KEY }), 'anne@example.test.evil.com')).toBe(false)
    expect(isWalk(env, req({ 'x-walk-key': `${KEY}x` }), 'anne@example.test')).toBe(false)
    expect(isWalk(env, req(), 'anne@example.test')).toBe(false)
    expect(isWalk({} as never, req({ 'x-walk-key': '' }), 'anne@example.test')).toBe(false) // unset on the Worker: no one is a walk
    expect(isWalk({ WALK_KEY: 'short' } as never, req({ 'x-walk-key': 'short' }), 'anne@example.test')).toBe(false)
  })

  it('lets the walk through both Turnstile doors, and only the walk', async () => {
    const post = (fn: typeof forgot, path: string, body: unknown, headers: Record<string, string> = {}) => {
      const r = realDb()
      return fn({ env: { ...r.env, ...turnstileOn, WALK_KEY: KEY, SESSION_SECRET: KEY, RESEND_API_KEY: 'k', MAIL_FROM: 'a@b.c' }, request: new Request(`https://x.test/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '9.9.9.9', ...headers }, body: JSON.stringify(body) }) } as never) as Promise<Response>
    }
    const walker = { email: 'anne-x@example.test', password: 'longenough', displayName: 'Anne' }
    expect((await post(signup, 'auth/signup', walker, { 'x-walk-key': KEY })).status).toBe(201)
    expect((await post(forgot, 'auth/forgot', { email: walker.email }, { 'x-walk-key': KEY })).status).toBe(200)
    expect((await post(signup, 'auth/signup', walker)).status).toBe(400) // no key: the widget is asked for
    expect((await post(signup, 'auth/signup', { ...walker, email: 'anne@gmail.com' }, { 'x-walk-key': KEY })).status).toBe(400)
  })

  it('never mails a walk address', async () => {
    const fake = vi.fn(async () => new Response('{"id":"r"}')) as unknown as typeof fetch
    const env = { RESEND_API_KEY: 'k', MAIL_FROM: 'a@b.c' } as never
    expect(await sendMail(env, { to: 'julie@example.test', subject: 's', text: 't' }, fake)).toEqual({ id: '' })
    expect(fake).not.toHaveBeenCalled()
    await sendMail(env, { to: 'julie@b.co', subject: 's', text: 't' }, fake)
    expect(fake).toHaveBeenCalledOnce()
  })
})
