import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAttempt } from '../lib/attempt'
import { K } from '../lib/query'
import { useLang, useT } from '../i18n'
import { ago } from '../lib/format'
import { Icon } from './Icon'
import { QueryError } from './QueryError'
import { Refusal } from './Refusal'

const plain = { color: 'inherit', textDecoration: 'none' } as const
const listStyle = { listStyle: 'none', margin: '0.5rem 0 0', padding: 0 } as const

interface Note {
  id: string
  kind: string
  title: string
  body: string | null
  url: string | null
  created_at: number
  read_at?: number | null
}

// The bell in the header: what happened that you have not seen (someone invited you, a rencontre changed, a family answered, a
// reminder), unread first, then what you already read in the last 30 days so nothing has to be caught in the moment. A dot, never a
// number (calm). It needs no permission and no email: it is the same list the phone notification is made from. A tap opens the thing
// and marks it read.
export function NotificationBell() {
  const t = useT()
  const { lang } = useLang()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const q = useQuery({ queryKey: K.notificationsAll, queryFn: () => api<{ notifications: Note[] }>('notifications?all=1'), refetchInterval: 60_000 })
  const refresh = () => void qc.invalidateQueries({ queryKey: K.notifications })
  // One item, read by opening it: quiet if it fails, the parent is already on their way to that page.
  const read = useMutation({ mutationFn: (id: string) => api('notifications', { method: 'POST', body: { id } }), onSuccess: refresh })
  const all = useAttempt()
  const readAll = () => all.run('all', async () => {
    await api('notifications', { method: 'POST', body: { readAll: true } })
    refresh()
  })
  const allErr = all.err('all')

  // Closes on Escape and on a tap anywhere else.
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
      all.clear() // a refusal already seen is not said again the next time it opens
    }
  }, [open])

  const items = q.data?.notifications ?? []
  const fresh = items.filter((n) => !n.read_at)
  const before = items.filter((n) => n.read_at)
  const label = fresh.length > 0 ? `${t.notif.title} · ${t.notif.hasNew}` : t.notif.title

  const row = (n: Note) => {
    const head = (
      <>
        <strong>{n.title}</strong> <span className="muted small">{ago(n.created_at, lang)}</span>
      </>
    )
    return (
      <li key={n.id} className={`linkrow ${n.read_at ? '' : 'bell--new'}`}>
        {n.url ? <Link to={n.url} style={plain} onClick={() => { setOpen(false); if (!n.read_at) read.mutate(n.id) }}>{head}</Link> : <span>{head}</span>}
        {n.body && <p className="muted small" style={{ margin: 0 }}>{n.body}</p>}
      </li>
    )
  }

  return (
    <div className="bell" ref={box}>
      <button type="button" className="tool tool--icon bell__btn" aria-label={label} title={label} aria-expanded={open} aria-controls="bell-panel" onClick={() => setOpen((o) => !o)}>
        <Icon name="bell" />
        {fresh.length > 0 && <i className="bell__dot" aria-hidden="true" />}
      </button>
      {open && (
        <section id="bell-panel" className="bell__panel" aria-label={t.notif.title}>
          <div className="row">
            <h2 style={{ margin: 0 }}>{t.notif.title}</h2>
            {fresh.length > 0 && <button type="button" className="btn btn--small" disabled={all.busy('all')} onClick={() => void readAll()}>{t.notif.readAll}</button>}
          </div>
          {fresh.length > 0 && allErr && <Refusal err={allErr} />}
          {/* No data yet: a read that failed, or that waits for the network, is not « nothing new ». */}
          {!q.data && (q.isError || q.isPaused ? <QueryError error={q.error} onRetry={() => void q.refetch()} /> : <p className="muted" role="status">{t.common.loading}</p>)}
          {q.data && items.length === 0 && <p className="muted">{t.notif.none}</p>}
          {fresh.length > 0 && <ul className="list" style={listStyle} aria-label={t.notif.newTitle}>{fresh.map(row)}</ul>}
          {before.length > 0 && (
            <>
              <h3 className="muted small" style={{ margin: '1rem 0 0' }}>{t.notif.earlier}</h3>
              <ul className="list" style={listStyle}>{before.map(row)}</ul>
            </>
          )}
        </section>
      )}
    </div>
  )
}
