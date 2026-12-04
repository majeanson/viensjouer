// Which addresses the SPA could ever show a page for. With `not_found_handling =
// "single-page-application"` every unknown path got index.html with a 200, so bot probes
// (/phpinfo.php, /.env, /webroot/index.php/_environment) looked like real pages to an outside
// review. worker/index.ts answers those with the same HTML and a 404 instead: a browser still
// boots the app and the router's `*` sends the visitor home.

// The routes of src/router.tsx. A new <Route path=…> there must be added here too
// (spaRoutes.test.ts fails otherwise). The last one is the paper code: `/lune-miel`.
export const SPA_ROUTES = [
  '/',
  '/r/:token',
  '/w/:token',
  '/rencontres',
  '/rencontres/nouvelle',
  '/rencontres/:id',
  '/rencontres/:id/cartes',
  '/enfants',
  '/calendrier',
  '/fenetres',
  '/amis',
  '/cercle',
  '/confidentialite',
  '/compte',
  '/garder',
  '/stop/:token',
  '/rejoindre',
  '/oubli',
  '/reinitialiser',
  '/familles',
  '/:token',
] as const

// A file, never a code. Kept narrow on purpose: normalizeLinkCode forgives dots, so
// `h7kq.3wpm` is a real invitation; only a leading dot, a trailing `~` (editor backups) or
// an extension bots probe for marks a file.
const FILE_SEGMENT = /^\.|~$|\.(php\d?|phtml|aspx?|jsp|cgi|env|old|orig|save|bak|swp|sql|git|ini|log|ya?ml|zip|gz|tar)$/i

const PATTERNS = SPA_ROUTES.map((r) => r.split('/').filter(Boolean))

export function isSpaRoute(path: string): boolean {
  const segs = path.split('/').filter(Boolean)
  if (segs.some((s) => FILE_SEGMENT.test(s))) return false
  // React Router matches without regard to case, so `/Rencontres` is a page too.
  return PATTERNS.some((p) => p.length === segs.length && p.every((part, i) => part.startsWith(':') || part.toLowerCase() === segs[i].toLowerCase()))
}
