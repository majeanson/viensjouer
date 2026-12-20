import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FR } from '../../src/i18n.fr'
import { EN } from '../../src/i18n.en'

// The design tokens are plain text in three kinds of file, so the build reads the text. (This lives beside the
// other source-reading guards because the SPA's tsconfig has no Node types.)
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name).replace(/\\/g, '/')]))
const css = readFileSync('src/styles.css', 'utf8')
const html = readFileSync('index.html', 'utf8')
const theme = readFileSync('src/lib/theme.ts', 'utf8')
const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as { background_color: string; theme_color: string }
const hex = (re: RegExp, src: string) => src.match(re)?.[1]?.toLowerCase()

describe('paper colour', () => {
  // Three places say what « paper » is: the --paper token, the browser-chrome metas, the manifest. They drifted once
  // (three slightly different creams); this keeps them one colour per theme.
  const light = hex(/:root \{[^}]*?--paper: (#[0-9a-f]{6})/i, css)
  const dark = hex(/:root\[data-theme='dark'\] \{[^}]*?--paper: (#[0-9a-f]{6})/i, css)
  it('is one colour per theme in the stylesheet, theme.ts, the metas and the manifest', () => {
    expect(light).toMatch(/^#[0-9a-f]{6}$/)
    expect(dark).toMatch(/^#[0-9a-f]{6}$/)
    expect(hex(/PAPER[^=]*=\s*\{\s*light: '(#[0-9a-f]{6})'/i, theme)).toBe(light)
    expect(hex(/dark: '(#[0-9a-f]{6})' \}/i, theme)).toBe(dark)
    expect(html).toContain(`content="${light}" media="(prefers-color-scheme: light)"`)
    expect(html).toContain(`content="${dark}" media="(prefers-color-scheme: dark)"`)
    expect(manifest.background_color.toLowerCase()).toBe(light)
    expect(manifest.theme_color.toLowerCase()).toBe(light)
    // the first-paint script sets the chrome colour for a saved choice, so it must carry the same two colours
    const boot = readFileSync('public/theme-bootstrap.js', 'utf8').toLowerCase()
    expect(boot).toContain(`'${light}'`)
    expect(boot).toContain(`'${dark}'`)
  })
  it('tells the browser which scheme each theme is, so native controls follow the in-app toggle', () => {
    expect(css).toMatch(/:root \{\s*color-scheme: light;/)
    expect(css).toMatch(/:root\[data-theme='dark'\] \{\s*color-scheme: dark;/)
  })
})

describe('index.html without JavaScript', () => {
  // A crawler, a link preview or a reader with scripts off only gets the raw page: it must say what this is, in house copy.
  it('carries words inside #root', () => {
    const root = html.match(/<div id="root">([\s\S]*?)<\/div>/)?.[1] ?? ''
    expect(root.replace(/<[^>]*>/g, '').trim()).not.toBe('')
  })
  it('has no em-dash', () => {
    expect(html).not.toContain('—')
  })
  it('has no emoji', () => {
    expect(html).not.toMatch(/\p{Extended_Pictographic}/u)
  })
  // A stranger walk read only this block and could not tell who runs the site or where children's data goes.
  it('links to the privacy page and says who built it', () => {
    const root = html.match(/<div id="root">([\s\S]*?)<\/div>/)?.[1] ?? ''
    expect(root).toContain('<a href="/confidentialite">')
    expect(root).toContain('<a href="https://marcportal.com" rel="noopener">marc.portal</a>')
  })
  // The same stranger walk found it French only with no way to switch. The regex above stops at the first </div>,
  // so the English must stay in <p lang="en"> (a nested div would hide the rest of #root from these checks).
  it('says it in English too, links included', () => {
    const root = html.match(/<div id="root">([\s\S]*?)<\/div>/)?.[1] ?? ''
    const en = [...root.matchAll(/<p lang="en">([\s\S]*?)<\/p>/g)].map((m) => m[1]).join('\n')
    expect(en.replace(/<[^>]*>/g, '').trim()).not.toBe('')
    expect(en).toContain('<a href="/confidentialite">Privacy</a>')
    expect(en).toContain('Built by <a href="https://marcportal.com" rel="noopener">marc.portal</a>')
    expect(root.indexOf('lang="en"')).toBeGreaterThan(root.indexOf('Bâti par'))
  })
  // The first-visit report found « no way in »: it said the organizer makes an account, not how. The labels come
  // from the dictionaries so renaming a button on the Door fails here instead of leaving this page out of date.
  it('names both ways to start, in both languages', () => {
    const root = html.match(/<div id="root">([\s\S]*?)<\/div>/)?.[1] ?? ''
    const text = root.replace(/<[^>]*>/g, '')
    for (const label of [FR.door.noAccount, FR.trial.button, EN.door.noAccount, EN.trial.button]) expect(text).toContain(label)
  })
})

describe('css custom properties', () => {
  // A `var(--x)` with no declaration is silent: the property drops out (a Face with no colour rendered a transparent
  // circle). Every custom property used in src must be declared in styles.css or set inline where it is used.
  const files = walk('src').filter((f) => /\.(css|tsx?)$/.test(f) && !f.endsWith('.test.ts'))
  const text = files.map((f) => readFileSync(f, 'utf8')).join('\n')
  const declared = new Set([...text.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]))
  const used = new Set([...text.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))
  it('reads the sources (not an empty folder)', () => {
    expect(declared.has('--paper')).toBe(true)
    expect(used.size).toBeGreaterThan(10)
  })
  it('declares every var(--x) it uses', () => {
    expect([...used].filter((v) => !declared.has(v))).toEqual([])
  })
})

describe('stylesheet order', () => {
  it('never re-positions an absolutely placed control further down the file', () => {
    // A later `position: relative` on the same specificity silently beats `position: absolute` (the photo remove
    // button once fell out of its corner this way). Every selector placed absolute must not be listed in a later relative rule.
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].split(',').map((x) => x.trim()), body: m[2] }))
    rules.forEach((r, i) => {
      if (!/position:\s*absolute/.test(r.body)) return
      for (const later of rules.slice(i + 1)) {
        if (!/position:\s*relative/.test(later.body)) continue
        expect(later.sel.filter((s) => r.sel.includes(s)), `${r.sel.join(', ')} is absolute, then relative again`).toEqual([])
      }
    })
  })
})
