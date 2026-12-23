import { useState, type FormEvent } from 'react'
import { ValidForm } from '../components/ValidForm'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api, isStatus } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useT } from '../i18n'
import { Header } from '../components/Header'
import { Icon } from '../components/Icon'
import { QueryError } from '../components/QueryError'

// /rejoindre?t=<token> — the other parent redeems their invitation: own name, email and
// password, added to the inviting household, signed in on the spot.
export function Join() {
  const t = useT()
  const nav = useNavigate()
  const { refresh } = useAuth()
  const [params] = useSearchParams()
  const token = params.get('t') ?? ''
  const q = useQuery({ queryKey: ['join', token], queryFn: () => api<{ household: string; inviter: string | null }>(`join?t=${encodeURIComponent(token)}`), retry: false, enabled: !!token })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    try {
      await api('join', { method: 'POST', body: { token, ...Object.fromEntries(new FormData(e.currentTarget).entries()) } })
      await refresh()
      nav('/rencontres', { replace: true })
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : t.common.error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="shell">
      <Header />
      <main id="main" tabIndex={-1}>
      {/* Only a 404 means the link is dead. Any other failure offers a retry, or keeps the form if it is already open. */}
      {!token ? (
        <div className="notice notice--err">{t.parent.dead}</div>
      ) : q.isError && (!q.data || isStatus(q.error, 404)) ? (
        <QueryError error={q.error} dead={t.parent.dead} onRetry={() => void q.refetch()} />
      ) : q.data ? (
        <>
          <h1>{t.parent.joinTitle(q.data.household)}</h1>
          <p className="muted">{t.parent.joinHint(q.data.inviter ?? '')}</p>
          <ValidForm className="card" onSubmit={submit}>
            <label className="field"><span><Icon name="user" />{t.auth.displayName}</span><input className="input" name="displayName" required maxLength={60} autoComplete="given-name" /></label>
            <label className="field"><span><Icon name="mail" />{t.auth.email}</span><input className="input" name="email" type="email" required autoComplete="email" /></label>
            <label className="field"><span><Icon name="lock" />{t.auth.password}</span><input className="input" name="password" type="password" required minLength={8} autoComplete="new-password" /></label>
            {err && <div className="notice notice--err" role="alert">{err}</div>}
            <button className="btn btn--primary btn--big" disabled={busy}>{busy ? t.auth.working : t.parent.joinSend}</button>
          </ValidForm>
        </>
      ) : (
        <p className="muted">{t.common.loading}</p>
      )}
      </main>
    </div>
  )
}
