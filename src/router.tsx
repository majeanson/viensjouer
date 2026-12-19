import { lazy, Suspense, useRef } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './lib/auth'
const Door = lazy(() => import('./pages/Door').then((m) => ({ default: m.Door })))
const TwoPane = lazy(() => import('./pages/TwoPane').then((m) => ({ default: m.TwoPane })))
const EncounterNew = lazy(() => import('./pages/EncounterNew').then((m) => ({ default: m.EncounterNew })))
const EncounterDetail = lazy(() => import('./pages/EncounterDetail').then((m) => ({ default: m.EncounterDetail })))
const Cards = lazy(() => import('./pages/Cards').then((m) => ({ default: m.Cards })))
const Children = lazy(() => import('./pages/Children').then((m) => ({ default: m.Children })))
const Friends = lazy(() => import('./pages/Friends').then((m) => ({ default: m.Friends })))
const Reply = lazy(() => import('./pages/Reply').then((m) => ({ default: m.Reply })))
const Join = lazy(() => import('./pages/Join').then((m) => ({ default: m.Join })))
const StopMail = lazy(() => import('./pages/StopMail').then((m) => ({ default: m.StopMail })))
const Keep = lazy(() => import('./pages/Keep').then((m) => ({ default: m.Keep })))
const Privacy = lazy(() => import('./pages/Privacy').then((m) => ({ default: m.Privacy })))
const Account = lazy(() => import('./pages/Account').then((m) => ({ default: m.Account })))
const WindowReply = lazy(() => import('./pages/WindowReply').then((m) => ({ default: m.WindowReply })))
const Forgot = lazy(() => import('./pages/Forgot').then((m) => ({ default: m.Forgot })))
const Reset = lazy(() => import('./pages/Forgot').then((m) => ({ default: m.Reset })))
// The signed-in frame (header, tabs, theme switch, faces) is lazy too: the reply page, the one most people
// ever see, never shows it, and it was ~1.5 KB gzip of the first load. Private starts fetching it while the
// session check is still in flight, so a signed-in page waits no longer than before.
const loadShell = () => import('./components/Shell')
const Shell = lazy(() => loadShell().then((m) => ({ default: m.Shell })))
import { useT } from './i18n'
import { CODE_RE } from './lib/link'
import { usePageTitle } from './lib/pageTitle'
import { ErrorBoundary } from './components/ErrorBoundary'
import { QueryError } from './components/QueryError'

// `/r/:token` — and its paper spelling, a bare `/<xxxx-xxxx>` — is the one route a
// stranger lands on; everything else is the host's.
function CodeOrHome() {
  const code = location.pathname.replace(/^\/+|\/+$/g, '')
  return CODE_RE.test(code) ? <Reply /> : <Navigate to="/" replace />
}
function Private({ children }: { children: React.ReactNode }) {
  const { loading, me, failed, refresh } = useAuth()
  const { pathname, search, hash } = useLocation()
  const t = useT()
  // A parent whose session is gone, or who opens a mail link on another device, signs in and lands on the page
  // they asked for: the address rides in router state, never in the URL (no open redirect). Once this page has
  // seen a signed-in parent, losing the session is a sign-out or an erased account, and the next person to sign
  // in on this device must not be sent to it.
  const seen = useRef(false)
  if (me.signedIn) seen.current = true
  // A head start only: if it fails, the lazy Shell below fails too and the ErrorBoundary says so.
  loadShell().catch(() => {})
  if (loading) return <p className="shell muted">{t.common.loading}</p>
  // The check failed and nobody is known: we do not know, so stay on this address with a retry instead of the
  // login form (a login, join or reset whose write worked lands here too). A retry that answers signed out goes home.
  if (!me.signedIn && failed) return <QueryError page error={null} onRetry={() => void refresh()} />
  if (!me.signedIn) return <Navigate to="/" replace state={seen.current ? undefined : { from: pathname + search + hash }} />
  return <Shell>{children}</Shell>
}

export function AppRoutes() {
  const t = useT()
  usePageTitle(t.appName)
  const { pathname } = useLocation()
  return (
    <ErrorBoundary resetKey={pathname}>
    <Suspense fallback={<div className="shell" aria-busy="true"><div className="card skeleton" style={{ marginTop: '4rem' }} /></div>}>
    <Routes>
      {/* A new route must also go in worker/spaRoutes.ts, or the Worker answers it with a 404 (spaRoutes.test.ts checks). */}
      <Route path="/" element={<Door />} />
      <Route path="/r/:token" element={<Reply />} />
      <Route path="/rencontres" element={<Private><TwoPane /></Private>} />
      <Route path="/rencontres/nouvelle" element={<Private><EncounterNew /></Private>} />
      <Route path="/rencontres/:id" element={<Private><TwoPane><EncounterDetail /></TwoPane></Private>} />
      <Route path="/rencontres/:id/cartes" element={<Private><Cards /></Private>} />
      <Route path="/enfants" element={<Private><Children /></Private>} />
      <Route path="/calendrier" element={<Navigate to="/rencontres" replace />} />
      <Route path="/fenetres" element={<Navigate to="/rencontres" replace />} />
      <Route path="/w/:token" element={<WindowReply />} />
      <Route path="/amis" element={<Private><Friends /></Private>} />
      <Route path="/cercle" element={<Navigate to="/amis" replace />} />
      <Route path="/confidentialite" element={<Privacy />} />
      <Route path="/compte" element={<Private><Account /></Private>} />
      <Route path="/garder" element={<Keep />} />
      <Route path="/stop/:token" element={<StopMail />} />
      <Route path="/rejoindre" element={<Join />} />
      <Route path="/oubli" element={<Forgot />} />
      <Route path="/reinitialiser" element={<Reset />} />
      <Route path="/familles" element={<Navigate to="/amis" replace />} />
      <Route path="/:token" element={<CodeOrHome />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
    </ErrorBoundary>
  )
}
