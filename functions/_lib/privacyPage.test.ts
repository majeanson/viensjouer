import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PRIVACY_EN } from '../../src/i18n.privacy.en'
import { PRIVACY_FR } from '../../src/i18n.privacy.fr'
import { privacyPage } from './privacyPage'

// /confidentialite without JavaScript used to show the home page blurb, with a privacy link pointing at itself.
// Read as text: this folder's tsconfig has no DOM types.
const index = readFileSync('index.html', 'utf8')
const page = privacyPage(index)
const rootOf = (html: string) => html.match(/<div id="root">([\s\S]*?)<\/div>/)?.[1] ?? ''
const root = rootOf(page)
const [french, english] = root.split('<section lang="en">')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const count = (src: string, part: string) => src.split(part).length - 1

describe('privacyPage', () => {
  it('carries every line of both dictionaries, French first', () => {
    for (const line of Object.values(PRIVACY_FR).flat(2)) expect(french).toContain(`>${esc(line)}</`)
    for (const line of Object.values(PRIVACY_EN).flat(2)) expect(english).toContain(`>${esc(line)}</`)
    expect(french).toContain('<h1>Ce qu’on garde</h1>')
    expect(french).toContain('Hébergé chez Cloudflare')
    expect(french).toContain('« Tout effacer »')
    expect(english).toContain('<h2>What we keep</h2>')
    expect(english).toContain('Hosted on Cloudflare')
    expect(english).toContain('“Erase everything”')
    expect(page.indexOf(PRIVACY_FR.lead)).toBeLessThan(page.indexOf(PRIVACY_EN.lead))
  })
  it('keeps the section order of Privacy.tsx', () => {
    const keys = [...readFileSync('src/pages/Privacy.tsx', 'utf8').matchAll(/\{text\.(\w+Title)\}/g)].map((m) => m[1] as 'hostTitle')
    expect(keys.length).toBe(6)
    expect([...french.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1])).toEqual(keys.map((k) => esc(PRIVACY_FR[k])))
    expect([...english.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1])).toEqual(keys.map((k) => esc(PRIVACY_EN[k])))
  })
  it('links home in both languages, keeps the credit, and drops the home page blurb', () => {
    for (const half of [french, english]) {
      expect(count(half, '<a href="/">')).toBe(1)
      expect(count(half, '<a href="https://marcportal.com" rel="noopener">marc.portal</a>')).toBe(1)
    }
    expect(page).not.toContain('href="/confidentialite"')
    for (const blurb of ['Le parent qui organise crée un compte', 'The organizing parent creates an account']) {
      expect(index).toContain(blurb)
      expect(page).not.toContain(blurb)
    }
  })
  it('has no em-dash, class or inline style', () => {
    expect(page).not.toContain('—')
    expect(root).not.toMatch(/ (class|style)=/)
  })
  it('names this page in the head and leaves every other tag alone', () => {
    expect(page).toContain('<title>Ce qu’on garde · Viens jouer</title>')
    expect(page).toContain('<meta property="og:title" content="Ce qu’on garde · Viens jouer" />')
    expect(page).toContain(`<meta name="description" content="${esc(PRIVACY_FR.lead)}" />`)
    expect(page).toContain(`<meta property="og:description" content="${esc(PRIVACY_FR.lead)}" />`)
    expect(page).toContain('<meta property="og:url" content="https://jouer.marcportal.com/confidentialite" />')
    const rest = (html: string) =>
      html
        .replace(rootOf(html), '')
        .split('\n')
        .filter((l) => !/<title>|name="description"|og:(title|description|url)"/.test(l))
    expect(rest(page)).toEqual(rest(index))
  })
  it('throws when #root or a tag to replace is missing, or when #root holds a nested div', () => {
    expect(() => privacyPage(index.replace('id="root"', 'id="app"'))).toThrow(/#root/)
    expect(() => privacyPage(index.replace('<div id="root">', '<div id="root"><div></div>'))).toThrow(/nested/)
    for (const tag of ['<title>', 'name="description"', '"og:title"', '"og:description"', '"og:url"']) expect(() => privacyPage(index.replace(tag, 'x')), tag).toThrow(/privacyPage/)
  })
})
