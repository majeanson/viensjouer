// /confidentialite for a reader without JavaScript. Every address gets the same index.html, whose #root holds the home
// page blurb, so the privacy link led back to itself and the real text never showed. The build (vite.config.ts) passes the
// finished index.html through here and emits dist/confidentialite.html, which Cloudflare's assets layer serves at
// /confidentialite. React still mounts on #root and replaces the text. Build-time only: the client never imports this.
import { EN } from '../../src/i18n.en.ts'
import { FR } from '../../src/i18n.fr.ts'
import { PRIVACY_EN } from '../../src/i18n.privacy.en.ts'
import { PRIVACY_FR } from '../../src/i18n.privacy.fr.ts'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const list = (items: string[]) => `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`

// The sections in the order src/pages/Privacy.tsx shows them. English sits under its own h2, so its sections are h3.
function sections(text: typeof PRIVACY_FR, h: 'h2' | 'h3'): string[] {
  const head = (title: string) => `<${h}>${esc(title)}</${h}>`
  return [
    `<p>${esc(text.lead)}</p>`,
    head(text.purposeTitle),
    `<p>${esc(text.purpose)}</p>`,
    head(text.requiredTitle),
    list(text.required),
    head(text.optionalTitle),
    `<p>${esc(text.optionalLead)}</p>`,
    `<dl>${text.optional.map(([what, gives]) => `<dt>${esc(what)}</dt><dd>${esc(gives)}</dd>`).join('')}</dl>`,
    head(text.sharedTitle),
    list(text.shared),
    head(text.hostTitle),
    list(text.host),
    head(text.removeTitle),
    list(text.remove),
  ]
}

// Exactly one match, or the build fails: a changed index.html must never ship the home page's words under this address.
function swap(html: string, what: string, re: RegExp, value: string): string {
  const found = html.match(new RegExp(re.source, 'g'))?.length ?? 0
  if (found !== 1) throw new Error(`privacyPage: expected one ${what} in index.html, found ${found}`)
  return html.replace(re, (_, open: string, close: string) => open + value + close)
}

export function privacyPage(indexHtml: string): string {
  const root = indexHtml.match(/<div id="root">([\s\S]*?)<\/div>/)?.[1]
  if (root === undefined) throw new Error('privacyPage: no #root block in index.html')
  // The match stops at the first </div>: a nested div would leave half of the home page behind.
  if (root.includes('<div')) throw new Error('privacyPage: #root in index.html holds a nested div')
  const credit = (re: RegExp) => root.match(re)?.[0].replace(' lang="en"', '') ?? ''

  const body = [
    `<h1>${esc(FR.privacy.title)}</h1>`,
    ...sections(PRIVACY_FR, 'h2'),
    '<p><a href="/">Retour à l’accueil</a></p>',
    credit(/<p>Bâti par .*?<\/p>/),
    '<section lang="en">',
    `<h2>${esc(EN.privacy.title)}</h2>`,
    ...sections(PRIVACY_EN, 'h3'),
    '<p><a href="/">Back to the home page</a></p>',
    credit(/<p lang="en">Built by .*?<\/p>/),
    '</section>',
  ].filter(Boolean)

  // The site's own address, from index.html.
  const site = indexHtml.match(/<meta property="og:url" content="([^"]*)\/"/)?.[1]
  if (!site) throw new Error('privacyPage: no og:url ending in / in index.html')
  const title = esc(`${FR.privacy.title} · Viens jouer`)
  const description = esc(PRIVACY_FR.lead)
  let html = swap(indexHtml, '#root block', /(<div id="root">)[\s\S]*?(<\/div>)/, `\n      ${body.join('\n      ')}\n    `)
  html = swap(html, '<title>', /(<title>)[^<]*(<\/title>)/, title)
  html = swap(html, 'description', /(<meta name="description" content=")[^"]*(")/, description)
  html = swap(html, 'og:title', /(<meta property="og:title" content=")[^"]*(")/, title)
  html = swap(html, 'og:description', /(<meta property="og:description" content=")[^"]*(")/, description)
  return swap(html, 'og:url', /(<meta property="og:url" content=")[^"]*(")/, `${site}/confidentialite`)
}
