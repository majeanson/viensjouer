import { useState, type FormEvent } from 'react'
import { ValidForm } from '../components/ValidForm'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { useAttempt } from '../lib/attempt'
import { useAuth } from '../lib/auth'
import { useT } from '../i18n'
import { Header } from '../components/Header'
import { Icon } from '../components/Icon'
import { Refusal } from '../components/Refusal'
import { Turnstile } from '../components/Turnstile'

// « Mot de passe oublié » (/oubli) and its other half (/reinitialiser?t=<token>): one
// file, two small forms. The request always says « si un compte existe… » so the page
// reveals nothing about which addresses exist.
export function Forgot() {
  const t = useT()
  const [sent, setSent] = useState(false)
  const act = useAttempt()
  const err = act.err('send')
  const busy = act.busy('send')
  const [tsTries, setTsTries] = useState(0)
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<{ turnstile?: string | null }>('health'), staleTime: 60_000 })
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    await act.run('send', async () => {
      await api('auth/forgot', { method: 'POST', body: { email: f.get('email'), turnstile: f.get('turnstile') } })
      setSent(true)
    })
    setTsTries((n) => n + 1)
  }
  return (
    <div className="shell">
      <Header />
      <main id="main" tabIndex={-1}>
      <h1>{t.auth.forgotTitle}</h1>
      {sent ? (
        <div className="notice">{t.auth.forgotSent}</div>
      ) : (
        <ValidForm className="card" onSubmit={submit}>
          <label className="field"><span><Icon name="mail" />{t.auth.email}</span><input className="input" name="email" type="email" required autoComplete="email" /></label>
          {health.data?.turnstile && <Turnstile siteKey={health.data.turnstile} action="forgot" resetKey={tsTries} />}
          {err && <Refusal err={err} />}
          <button className="btn btn--primary btn--big" disabled={busy}>{busy ? t.auth.working : t.auth.forgotSend}</button>
        </ValidForm>
      )}
      <p className="small"><Link to="/">{t.encounters.back}</Link></p>
      </main>
    </div>
  )
}

export function Reset() {
  const t = useT()
  const nav = useNavigate()
  const { refresh } = useAuth()
  const [params] = useSearchParams()
  const token = params.get('t') ?? ''
  const act = useAttempt()
  const err = act.err('send')
  const busy = act.busy('send')
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const password = new FormData(e.currentTarget).get('password')
    void act.run('send', async () => {
      await api('auth/reset', { method: 'POST', body: { token, password } })
      await refresh()
      nav('/rencontres', { replace: true })
    })
  }
  return (
    <div className="shell">
      <Header />
      <main id="main" tabIndex={-1}>
      <h1>{t.auth.resetTitle}</h1>
      <ValidForm className="card" onSubmit={submit}>
        <label className="field"><span><Icon name="lock" />{t.auth.newPassword}</span><input className="input" name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
        {err && <Refusal err={err} />}
        <button className="btn btn--primary btn--big" disabled={busy || !token}>{busy ? t.auth.working : t.auth.resetSend}</button>
      </ValidForm>
      </main>
    </div>
  )
}
