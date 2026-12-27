import type { FormEvent } from 'react'
import { ValidForm } from '../components/ValidForm'
import { Navigate, useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { useAttempt } from '../lib/attempt'
import { useAuth } from '../lib/auth'
import { useT } from '../i18n'
import { Header } from '../components/Header'
import { Icon } from '../components/Icon'
import { QueryError } from '../components/QueryError'
import { Refusal } from '../components/Refusal'

// « Garder ma maisonnée » (/garder) — a trial parent turns the sandbox into a real account
// in place: same children, families and rencontres, a real email and password.
export function Keep() {
  const t = useT()
  const nav = useNavigate()
  const { me, refresh, loading, failed } = useAuth()
  const act = useAttempt()
  const err = act.err('send')
  const busy = act.busy('send')
  if (loading) return <p className="shell muted">{t.common.loading}</p>
  // A failed check is not « no trial here »: offer the retry rather than sending the trial parent away.
  if (!me.signedIn && failed) return <QueryError page error={null} onRetry={() => void refresh()} />
  if (!me.demo) return <Navigate to={me.signedIn ? '/rencontres' : '/'} replace />
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const body = Object.fromEntries(new FormData(e.currentTarget).entries())
    void act.run('send', async () => {
      await api('demo/claim', { method: 'POST', body })
      await refresh()
      nav('/rencontres', { replace: true })
    })
  }
  return (
    <div className="shell">
      <Header />
      <main id="main" tabIndex={-1}>
      <h1>{t.trial.keepTitle}</h1>
      <p className="muted">{t.trial.keepHint}</p>
      <ValidForm className="card" onSubmit={submit}>
        <label className="field"><span><Icon name="user" />{t.auth.displayName}</span><input className="input" name="displayName" required maxLength={60} autoComplete="given-name" /></label>
        <label className="field"><span><Icon name="mail" />{t.auth.email}</span><input className="input" name="email" type="email" required autoComplete="email" /></label>
        <label className="field"><span><Icon name="lock" />{t.auth.password}</span><input className="input" name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
        {err && <Refusal err={err} />}
        <button className="btn btn--primary btn--big" disabled={busy}>{busy ? t.auth.working : t.trial.keepSend}</button>
      </ValidForm>
      </main>
    </div>
  )
}
