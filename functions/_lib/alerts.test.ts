import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

// A refused form says so out loud: a red notice that draws an error variable (`err`, `add.error.message`) appears after an
// action, so it is an alert a screen reader announces. Red notices that are page content (« Annulée ») draw no error variable.
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.tsx') ? [join(d, f)] : []))
const NOTICE = /<\w+([^>]*\bnotice--err\b[^>]*)>\s*\{\s*(?:err\b|\w+\.error\b)/g

describe('an error after an action is announced', () => {
  const found = walk('src').flatMap((f) => {
    const src = readFileSync(f, 'utf8')
    return [...src.matchAll(NOTICE)].map((m) => ({ at: `${f.split(sep).join('/')}:${src.slice(0, m.index).split('\n').length}`, attrs: m[1] }))
  })
  it('every red notice that shows an error has role="alert"', () => {
    expect(found.length).toBeGreaterThan(10) // the pattern still finds them (fewer each time a page moves to `Refusal`, itself one of them)
    expect(found.filter((n) => !n.attrs.includes('role="alert"')).map((n) => n.at)).toEqual([])
  })
})
