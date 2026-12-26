import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAttempt } from '../lib/attempt'
import { useAuth } from '../lib/auth'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { Refusal } from './Refusal'

// « L'autre parent » — a one-use link that adds a second parent (own email and password) to
// this household. Hidden in a trial: a sandbox is swept after a day.
export function ParentInvite() {
  const t = useT()
  const { me } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['parent-invites'], queryFn: () => api<{ invites: { id: string; token: string }[] }>('parent-invite'), enabled: !me.demo })
  const [copied, setCopied] = useState<string | null>(null)
  // What each control says: 'make', or an open link by its id.
  const act = useAttempt()
  const refresh = () => qc.invalidateQueries({ queryKey: ['parent-invites'] })
  const make = () =>
    act.run('make', async () => {
      await api('parent-invite', { method: 'POST' })
      void refresh()
    })
  const drop = (id: string) =>
    act.run(id, async () => {
      await api('parent-invite', { method: 'DELETE', body: { id } })
      await refresh()
    })
  const failed = (area: string) => {
    const err = act.err(area)
    return err && <Refusal err={err} />
  }
  if (me.demo) return null
  const link = (token: string) => `${location.origin}/rejoindre?t=${token}`
  async function copy(token: string) {
    try {
      await navigator.clipboard.writeText(link(token))
      setCopied(token)
      setTimeout(() => setCopied(null), 1500)
    } catch {
      prompt(t.encounters.copy, link(token))
    }
  }
  return (
    <section style={{ marginTop: '1.5rem' }}>
      <h2><Icon name="users" />{t.parent.title}</h2>
      {!(q.data?.invites ?? []).length && <p className="muted small">{t.parent.hint}</p>}
      {(q.data?.invites ?? []).map((i) => (
        <div key={i.id} className="card">
          <div className="paper">{link(i.token)}</div>
          <p className="muted small">{t.parent.expires}</p>
          <div className="cluster">
            <button className="btn" onClick={() => void copy(i.token)}>{copied === i.token ? t.encounters.copied : t.encounters.copy}</button>
            <button className="btn btn--danger" disabled={act.busy(i.id)} onClick={() => void drop(i.id)}>{t.parent.withdraw}</button>
            {failed(i.id)}
          </div>
        </div>
      ))}
      <button className="btn" onClick={() => void make()} disabled={act.busy('make')}>{t.parent.make}</button>
      {failed('make')}
    </section>
  )
}
