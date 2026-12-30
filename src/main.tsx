import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { AppRoutes } from './router'
import { AuthProvider } from './lib/auth'
import { ToastProvider } from './lib/toast'
import { queryClient } from './lib/query'
import { LangContext, readLang, writeLang, type Dict, type Lang } from './i18n'
import './styles.css'

// Each language is two files (the two halves of its dictionary), fetched together and merged.
const loadDict = (l: Lang): Promise<Dict> =>
  l === 'en'
    ? Promise.all([import('./i18n.en'), import('./i18n.en.more')]).then(([a, b]) => ({ ...a.EN, ...b.EN_MORE }))
    : Promise.all([import('./i18n.fr'), import('./i18n.fr.more')]).then(([a, b]) => ({ ...a.FR, ...b.FR_MORE }))

// Shown when no dictionary could be fetched, so its words cannot come from one. The button reloads the page instead of
// importing again: a browser may remember a failed module, and after a deploy only a fresh index.html knows the new names.
function LoadFailed({ lang }: { lang: Lang }) {
  const fr = lang === 'fr'
  return (
    <div className="shell" role="alert">
      <div className="card" style={{ marginTop: '4rem' }}>
        <p style={{ marginTop: 0 }}>{fr ? 'La page n’a pas pu charger.' : 'The page could not load.'}</p>
        <button type="button" className="btn btn--primary" onClick={() => location.reload()}>{fr ? 'Réessayer' : 'Try again'}</button>
      </div>
    </div>
  )
}

function Root() {
  const [first] = useState<Lang>(readLang)
  // Each dictionary is its own chunk, loaded for the language the visitor needs. The first render waits for it (a blank
  // beat beats a flash of the other language). The language and its words change together, so they always match.
  const [shown, setShown] = useState<{ lang: Lang; dict: Dict } | null>(null)
  const [failed, setFailed] = useState(false)
  const lang = shown?.lang ?? first
  // The page's own language follows the visitor's (screen readers pick their voice from it), also on first load.
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  useEffect(() => {
    let live = true
    loadDict(first).then(
      (dict) => live && setShown({ lang: first, dict }),
      () => live && setFailed(true),
    )
    return () => {
      live = false
    }
  }, [first])
  // Switching keeps the page and swaps the words when they are ready. If they never come, nothing was changed or saved
  // yet: the page stays as it is, and the next press asks again.
  const setLang = (l: Lang) => {
    loadDict(l).then(
      (dict) => {
        writeLang(l)
        setShown({ lang: l, dict })
      },
      (e: unknown) => console.error('[lang]', e),
    )
  }
  if (!shown) return failed ? <LoadFailed lang={lang} /> : null
  return (
    <LangContext.Provider value={{ lang, setLang, dict: shown.dict }}>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <BrowserRouter>
            <ToastProvider>
              <AppRoutes />
            </ToastProvider>
          </BrowserRouter>
        </AuthProvider>
      </QueryClientProvider>
    </LangContext.Provider>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)

// Installable, never cached: see public/sw.js.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => {}))
}
