// The production walk (.github/workflows/stranger.yml) makes throwaway accounts through the REAL signup door, which Turnstile guards in
// production. An API call cannot solve a widget, so the walk carries the WALK_KEY secret (a Worker secret and a GitHub secret, the
// same value) in an `x-walk-key` header instead. The key is honoured ONLY for an address at example.test (RFC 2606: never a real
// inbox), so even a leaked key opens nothing a real person uses, and the app never mails that domain (mail.ts), so nothing leaves.
// Unset (local, tests) or shorter than 32 characters: no one is a walk, every real visitor still faces the widget.
import type { Env } from './env'
import { safeEqual } from './password'

export const WALK_DOMAIN = '@example.test'

export const isWalkAddress = (email: unknown): boolean => typeof email === 'string' && email.trim().toLowerCase().endsWith(WALK_DOMAIN)

/** True when this request is the production walk, for one of its own throwaway addresses. */
export function isWalk(env: Env, request: Request, email: unknown): boolean {
  const key = env.WALK_KEY
  const sent = request.headers.get('x-walk-key')
  return !!key && key.length >= 32 && !!sent && isWalkAddress(email) && safeEqual(sent, key)
}
