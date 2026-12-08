// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import worker from './index'
import { isSpaRoute, SPA_ROUTES } from './spaRoutes'

// A wrong address used to look like a real one: every path got the SPA shell with a 200.
describe('isSpaRoute', () => {
  it('accepts every route of the router, with sample params, a trailing slash and any case', () => {
    for (const p of [
      '',
      '/',
      'r/lune-miel',
      'w/h7kq-3wpm',
      'rencontres',
      'rencontres/nouvelle',
      'rencontres/e_123',
      'rencontres/e_123/cartes',
      'enfants',
      'calendrier',
      'fenetres',
      'amis',
      'cercle',
      'confidentialite',
      'compte',
      'garder',
      'stop/abc123',
      'rejoindre',
      'oubli',
      'reinitialiser',
      'familles',
      'amis/',
      'r/lune-miel/',
      'Rencontres',
    ])
      expect(isSpaRoute(p), p).toBe(true)
  })

  it('accepts a code the way people write it, dots included (normalizeLinkCode forgives them)', () => {
    for (const p of ['h7kq-3wpm', 'H7KQ3WPM', 'h7kq.3wpm', 'lune-miel', 'abeille-ancre', 'Lune-Miel/', 'abcd-efgh', 'ABCD-EFGH/', 'r/H7KQ.3WPM']) expect(isSpaRoute(p), p).toBe(true)
  })

  it('keeps the param routes open to any token', () => {
    for (const p of ['r/abcd-efgh', 'w/lune-miel', 'stop/abc123', 'r/anything']) expect(isSpaRoute(p), p).toBe(true)
  })

  it('refuses a bare segment that is neither a page nor a code shape (the probes from the Cloudflare log)', () => {
    for (const p of ['blog', 'panel', 'nova', 'inicio', 'horizon', 'wp-admin', 'phpinfo', 'info', 'Blog/', 'abc-defg']) expect(isSpaRoute(p), p).toBe(false)
  })

  it('keeps 8-letter words like /register and /password at 200: a real old code can look exactly like that', () => {
    expect(isSpaRoute('register')).toBe(true)
    expect(isSpaRoute('password')).toBe(true)
  })

  it('refuses two-part probes whose first part is no route', () => {
    for (const p of ['admin/dashboard', 'password/reset']) expect(isSpaRoute(p), p).toBe(false)
  })

  it('refuses the probes from the Cloudflare log and their kin', () => {
    for (const p of [
      'phpinfo.php',
      'phpinfo.php~',
      'phpinfo.php.old',
      'phpinfo.php.save',
      'webroot/index.php/_environment',
      '_profiler/phpinfo',
      '.env',
      'wp-login.php',
      'index.php',
      'backup.sql',
      '.git/config',
      'r/.env',
      'config.yml',
    ])
      expect(isSpaRoute(p), p).toBe(false)
  })

  it('refuses more segments than a route has, or an unknown first segment', () => {
    for (const p of ['r/lune-miel/x', 'rencontres/e_1/cartes/x', 'rencontres/e_1/autre', 'amis/x', 'wp-admin/setup', 'a/b/c/d/e']) {
      expect(isSpaRoute(p), p).toBe(false)
    }
  })

  it('knows every <Route path=…> of src/router.tsx', () => {
    const paths = [...readFileSync('src/router.tsx', 'utf8').matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]).filter((p) => p !== '*')
    expect(paths.length).toBeGreaterThan(10)
    expect(paths.filter((p) => !(SPA_ROUTES as readonly string[]).includes(p))).toEqual([])
  })
})

describe('the Worker in front of the assets', () => {
  const html = { 'content-type': 'text/html; charset=utf-8' }
  const files: Record<string, string> = {
    '/og-image.png': 'image/png',
    '/manifest.webmanifest': 'application/manifest+json',
    '/sw.js': 'text/javascript',
    '/robots.txt': 'text/plain',
    '/version.json': 'application/json',
  }
  // The ASSETS binding as wrangler configures it: real files as themselves, anything else the shell with a 200.
  const env = {
    ENVIRONMENT: 'development',
    ASSETS: {
      fetch: async (req: Request) => {
        const type = files[new URL(req.url).pathname]
        return new Response(type ? 'file' : '<!doctype html><div id="root"></div>', { status: 200, headers: type ? { 'content-type': type } : html })
      },
    },
  }
  const get = async (path: string) => {
    const req = new Request(`http://localhost${path}`, { headers: { accept: 'image/png' } })
    return worker.fetch!(req as never, env as never, {} as never)
  }

  it('answers a probe with the same shell and a 404', async () => {
    const res = await get('/phpinfo.php')
    expect(res.status).toBe(404)
    expect(res.headers.get('content-type')).toContain('text/html')
    expect(await res.text()).toContain('id="root"')
  })

  it('keeps a page and a code at 200', async () => {
    for (const p of ['/', '/rencontres', '/lune-miel', '/h7kq.3wpm', '/r/abcd-efgh', '/stop/abc123']) expect((await get(p)).status, p).toBe(200)
  })

  it('answers a bare unknown word with a 404', async () => {
    for (const p of ['/blog', '/horizon', '/admin/dashboard']) expect((await get(p)).status, p).toBe(404)
  })

  it('keeps real files at 200', async () => {
    for (const p of Object.keys(files)) expect((await get(p)).status, p).toBe(200)
  })
})
