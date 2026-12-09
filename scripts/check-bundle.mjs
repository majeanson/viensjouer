// The bundle guard, run by CI after `npm run build` (and by `npm run verify`).
//
// A parent opens an invitation from a text, on a phone, often on a slow connection. What that phone has to
// download before it can show the page is the whole product for them, so it has a budget:
//   1. the ENTRY (what every route needs: React, the router, Query, the dictionaries) stays under a cap
//   2. every other chunk (one per page, plus what pages share) stays under a smaller cap
//   3. the stylesheet stays small
// The caps are RATCHETS, like Horizon's: they come DOWN after a win, never back up. Sizes are gzip, measured
// from the real build. 2026-10-28: entry 83 KB (it was a single 136 KB file before the pages went lazy), the biggest shared chunk 15 KB once English became its own 8 KB chunk.
import { gzipSync } from 'node:zlib'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const KB = 1024
const ASSETS = join('dist', 'assets')
// Raised once, on purpose, in the 2026-10-28 audit pass (security screens, error/loading components, spacing and contrast tokens):
// 85 -> 86 KB entry, 5 -> 5.5 KB stylesheet. The ratchet applies from here: the next change that grows them pays for it elsewhere.
// (The entry-only cap became the first-load cap below on 2026-11-30.)
// 2026-10-28: the shared chunk that held the French dictionary hit 16.5 KB after two raises, so French became its own
// lazy chunk (i18n.fr, 9.8 KB), as English already was. The shared Icon chunk fell from 16.3 to 6.4 KB; the cap
// ratcheted down to 11 KB. The entry did not move: both dictionaries load before the first render, in parallel.
// 2026-10-29, decided on purpose and not a quiet raise: the French dictionary reached 11.1 KB with the features of that day (import,
// unsubscribe, digest, Reporté, bounce). The cap goes to 12 KB: the text IS the product, and both dictionaries load in parallel
// before the first render, so a KB there costs less than a KB of entry. The stylesheet goes 5.5 -> 6 KB (date pickers on iOS, the
// credit line, large-text fixes). The entry stays at 86 KB (85.0 now): the next feature that grows it pays for itself elsewhere.
// Later the same day the privacy page's long text moved to its own lazy chunk (src/i18n.privacy.*.ts), the French dictionary fell to 10.6 KB
// and the cap went back down to 11 KB: it was a bridge, not a new floor.
const CHUNK_GZ = 11 * KB
const CSS_GZ = 6 * KB
// 2026-11-30, Vite 8.4 (rolldown 1.3): the shared chunks the entry imported statically (i18n, Icon, query) are folded
// into the entry file. They were always part of the first download (modulepreloaded by index.html), so measuring the
// index-* file alone no longer meant anything. The entry row is now what index.html loads before the first render:
// the entry script plus its modulepreloads. That was 97.0 KB on Vite 8.3 under the 86 KB entry-only cap; it is 95.4 KB
// now, so the cap starts at 96 KB, below what really shipped. The ratchet applies from here.
// 2026-12-04: 95.1 KB of 96, too little headroom. The signed-in frame (Shell, and with it Header, Face, the theme switch
// and the palette) became lazy: the reply page never shows it, and Private fetches it while the session check is in
// flight. Header and Face now ride along with the pages that use them, and OfflineNotice left ErrorBoundary.tsx for its
// own file (only Shell and Reply show it). 95.1 -> 93.6 KB on Vite 8.4.0 (the lockfile's; a stale 8.3.5 install
// prints 95.0, 96.7 before: run `npm ci`), so the cap ratchets 96 -> 94 KB.
// 2026-12-09: the Dependabot bump (#14, Vite 8.4.0 -> 8.4.1) put it back at 93.9 KB. The whole icon set (Icon.tsx) sat in
// the entry for one alert icon on ErrorBoundary's crash card; that card now draws it from IconFrame.tsx (the svg frame
// and that one path), and Icon became a shared chunk that Reply and Door modulepreload in parallel with themselves.
// 93.9 -> 91.7 KB on Vite 8.4.1, so the cap ratchets 94 -> 93 KB.
const FIRST_LOAD_GZ = 93 * KB

const files = readdirSync(ASSETS)
const gz = (f) => gzipSync(readFileSync(join(ASSETS, f))).length
const problems = []
const rows = []
const html = readFileSync(join('dist', 'index.html'), 'utf8')
const firstLoad = [...html.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)].map((m) => m[1])
const firstLoadGz = firstLoad.reduce((sum, f) => sum + gz(f), 0)
if (firstLoadGz > FIRST_LOAD_GZ)
  problems.push(`first load (${firstLoad.join(' + ')}): ${(firstLoadGz / KB).toFixed(1)} KB gzip, over its ${(FIRST_LOAD_GZ / KB).toFixed(1)} KB cap`)

for (const f of files) {
  if (f.endsWith('.js')) {
    if (/^index-/.test(f)) {
      rows.push(['entry', `${firstLoad.join(' + ')} (first load)`, firstLoadGz, FIRST_LOAD_GZ])
      continue
    }
    const size = gz(f)
    rows.push(['chunk', f, size, CHUNK_GZ])
    if (size > CHUNK_GZ) problems.push(`${f}: ${(size / KB).toFixed(1)} KB gzip, over its ${(CHUNK_GZ / KB).toFixed(0)} KB cap (lazy chunk)`)
  } else if (f.endsWith('.css')) {
    const size = gz(f)
    rows.push(['css', f, size, CSS_GZ])
    if (size > CSS_GZ) problems.push(`${f}: ${(size / KB).toFixed(1)} KB gzip, over the ${(CSS_GZ / KB).toFixed(1)} KB stylesheet cap`)
  }
}

if (!rows.some((r) => r[0] === 'entry')) problems.push('no entry chunk found: did the build run?')
// Every page must stay a lazy chunk of its own: a page folded back into the entry is the regression this guards.
for (const page of ['Reply', 'EncounterDetail', 'Door']) if (!files.some((f) => f.startsWith(`${page}-`) && f.endsWith('.js'))) problems.push(`${page} is no longer its own lazy chunk`)

for (const [kind, f, size, cap] of rows.sort((a, b) => b[2] - a[2]).slice(0, 6)) console.log(`${kind.padEnd(5)} ${(size / KB).toFixed(1).padStart(6)} KB / ${+(cap / KB).toFixed(1)} KB  ${f}`)
if (problems.length) {
  console.error('\nBundle budget exceeded:\n - ' + problems.join('\n - '))
  process.exit(1)
}
console.log('bundle budget ok')
