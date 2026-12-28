import { useState, type FormEvent, type ReactNode } from 'react'
import { ValidForm } from '../components/ValidForm'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { useAttempt } from '../lib/attempt'
import { useAuth } from '../lib/auth'
import { useT } from '../i18n'
import { ParentInvite } from '../components/ParentInvite'
import { HomeCardForm } from '../components/HomeCard'
import { useInstall } from '../lib/install'
import { CalendarFeed } from '../components/CalendarFeed'
import { AvatarPicker } from '../components/AvatarPicker'
import { useQuery } from '@tanstack/react-query'
import { Icon, type IconName } from '../components/Icon'
import { NotificationsCard } from '../components/NotificationsCard'
import { Credit } from '../components/Credit'
import { Refusal } from '../components/Refusal'
import { useAutosave } from '../lib/autosave'

// « Mon compte » — one tab at a time, kept in the address (?tab=) so a link or a refresh lands on it:
// who I am, my household, my calendar and the app, my security, my data (what is kept, a download, « tout effacer »).
const TABS = ['profile', 'notifications', 'home', 'calendar', 'security', 'data'] as const
type Tab = (typeof TABS)[number]

// One row of the account: closed it is a line, opened (a tap, or ?tab= in the address) it holds its form. Its content is only
// mounted once opened, so a closed row costs no request.
function Sec({ id, icon, open, onOpen, children }: { id: Tab; icon: IconName; open: boolean; onOpen: (id: Tab, on: boolean) => void; children: ReactNode }) {
  const t = useT()
  const [shown, setShown] = useState(open)
  return (
    <details className="fold" id={`sec-${id}`} open={open} onToggle={(e) => { if (e.currentTarget.open) setShown(true); onOpen(id, e.currentTarget.open) }}>
      <summary><span><Icon name={icon} />{t.account.tabs[id]}</span></summary>
      <div className="card--nest">{shown && children}</div>
    </details>
  )
}

export function Account() {
  const t = useT()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { me, refresh } = useAuth()
  const [params, setParams] = useSearchParams()
  const asked = params.get('tab')
  const tab: Tab = TABS.find((x) => x === asked) ?? 'profile'
  // One each: a new try takes away its own old words, never another action's (a first name still unsaved keeps saying so).
  const name = useAttempt()
  const prefs = useAttempt()
  const mail = useAttempt()
  const password = useAttempt()
  const everywhere = useAttempt()
  const erasing = useAttempt()
  const failed = (act: ReturnType<typeof useAttempt>, area = 'send') => {
    const err = act.err(area)
    return err && <Refusal err={err} />
  }
  const done = (act: ReturnType<typeof useAttempt>) => {
    const note = act.note('send')
    return note && <p className="small" role="status" style={{ margin: '0.5rem 0 0' }}>{note}</p>
  }
  // The row that is open lives in the address, so a link or a refresh lands on it (the profile is the default).
  const pick = (id: Tab, on: boolean) => { if (on && id !== tab) setParams(id === 'profile' ? {} : { tab: id }, { replace: true }) }
  // The first name saves itself a moment after you stop typing.
  const nameAuto = useAutosave('profile-form', async (f) => {
    const displayName = String(new FormData(f).get('displayName') ?? '').trim()
    if (!displayName) return
    let ok = false
    await name.run('send', async () => {
      await api('profile', { method: 'PATCH', body: { displayName } })
      await refresh()
      ok = true
    })
    // `run` keeps the failure to itself; the autosave must know, or it would say « Enregistré ».
    if (!ok) throw new Error('not saved')
  })
  const install = useInstall()
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<{ photos: boolean }>('health'), staleTime: 60_000 })
  const busy = erasing.busy('send')
  function erase(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const body = { password: String(new FormData(e.currentTarget).get('password') ?? '') }
    void erasing.run('send', async () => {
      await api('household', { method: 'DELETE', body })
      qc.clear()
      await refresh()
      nav('/', { replace: true })
    })
  }
  return (
    <>
      <h1>{t.account.title}</h1>
      <div className="stack">
        <Sec id="profile" icon="user" open={tab === 'profile'} onOpen={pick}>
          <div>
            <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
            <AvatarPicker
              stacked
              name={me.displayName ?? ''}
              colour="var(--host)"
              src={me.photo ? `/api/avatar/parent/me?v=${me.photo}` : null}
              enabled={!!health.data?.photos && !me.demo}
              label={t.avatar.add}
              onUpload={async (blob) => { await api('avatar?kind=parent', { method: 'POST', body: blob }); await refresh() }}
              onRemove={async () => { await api('avatar', { method: 'DELETE', body: { kind: 'parent' } }); await refresh() }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
            <ValidForm id="profile-form" onSubmit={(ev) => { ev.preventDefault(); void nameAuto.flush() }} onChange={nameAuto.poke}>
              <label className="field"><span><Icon name="user" />{t.profile.name}</span><input className="input" name="displayName" required maxLength={60} defaultValue={me.displayName ?? ''} autoComplete="given-name" /></label>
              <p className="muted small" role="status" style={{ margin: '0.25rem 0 0', minHeight: '1.2em' }}>{nameAuto.state === 'saved' ? <><Icon name="check" />{t.profile.saved}</> : nameAuto.state === 'saving' ? '…' : ''}</p>
              {failed(name)}
            </ValidForm>
            <p className="muted small" style={{ margin: '0.75rem 0 0', overflowWrap: 'anywhere' }}><Icon name="mail" />{me.email}</p>
            </div>
            </div>
            {me.mail && !me.demo && (
              <details className="fold" style={{ marginTop: '1rem' }}>
                <summary><span><Icon name="mail" />{t.profile.emails}</span></summary>
                <div>
                {([
                  ['remindHost', !!me.remindHost, t.profile.remindHost, t.profile.remindHostHint],
                  ['notifyAnswers', !!me.notifyAnswers, t.profile.notifyAnswers, t.profile.notifyAnswersHint],
                  ['weeklyDigest', !!me.weeklyDigest, t.profile.weeklyDigest, t.profile.weeklyDigestHint],
                ] as const).map(([key, on, label, hint]) => (
                  <div key={key} style={{ marginTop: '1rem' }}>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={prefs.busy(key)}
                        onChange={(ev) => {
                          const body = { [key]: ev.currentTarget.checked }
                          void prefs.run(key, async () => {
                            await api('profile', { method: 'PATCH', body })
                            await refresh()
                          })
                        }}
                      />
                      <span>{label}<span className="small muted" style={{ display: 'block', fontWeight: 400 }}>{hint}</span></span>
                    </label>
                    {failed(prefs, key)}
                  </div>
                ))}
                <div style={{ marginTop: '1rem' }}>
                  <p className="muted small" style={{ margin: '0 0 0.5rem' }}>{t.profile.testMailHint}</p>
                  <button
                    className="btn"
                    disabled={mail.busy('send')}
                    onClick={() =>
                      void mail.run('send', async () => {
                        const r = await api<{ to: string }>('test-mail', { method: 'POST', body: {} })
                        mail.say('send', t.profile.testMailSent(r.to))
                      })
                    }
                  >
                    <Icon name="mail" />{t.profile.testMail}
                  </button>
                  {failed(mail)}
                  {done(mail)}
                </div>
                </div>
              </details>
            )}
          </div>
        </Sec>
        <Sec id="notifications" icon="bell" open={tab === 'notifications'} onOpen={pick}><NotificationsCard /></Sec>

        <Sec id="home" icon="home" open={tab === 'home'} onOpen={pick}>
          <>
            <div className="card card--nest"><ParentInvite /></div>
            <div className="card card--nest"><HomeCardForm /></div>
          </>
        </Sec>

        <Sec id="calendar" icon="calendar" open={tab === 'calendar'} onOpen={pick}>
          <>
            <CalendarFeed />
            {!install.installed && (install.canPrompt || install.ios) && (
              <div className="card">
                <h2><Icon name="download" />{t.install.title}</h2>
                <p className="muted small">{install.ios ? t.install.ios : t.install.hint}</p>
                {install.canPrompt && <button className="btn btn--primary" onClick={() => void install.install()}>{t.install.button}</button>}
              </div>
            )}
          </>
        </Sec>

        <Sec id="security" icon="lock" open={tab === 'security'} onOpen={pick}>
          <div>
            <ValidForm
              onSubmit={(e: FormEvent<HTMLFormElement>) => {
                e.preventDefault()
                const form = e.currentTarget
                const f = new FormData(form)
                void password.run('send', async () => {
                  await api('password', { method: 'POST', body: { current: String(f.get('current') ?? ''), next: String(f.get('next') ?? '') } })
                  form.reset()
                  password.say('send', t.account.security.changed)
                })
              }}
            >
              <label className="field"><span>{t.account.security.current}</span><input className="input" name="current" type="password" required autoComplete="current-password" /></label>
              <label className="field"><span>{t.account.security.next}</span><input className="input" name="next" type="password" required minLength={8} autoComplete="new-password" /></label>
              <button className="btn" disabled={password.busy('send')}>{t.account.security.change}</button>
              {failed(password)}
              {done(password)}
            </ValidForm>
            <p className="muted small" style={{ margin: '0.75rem 0 0.5rem' }}>{t.account.security.everywhereHint}</p>
            <button
              className="btn"
              disabled={everywhere.busy('send')}
              onClick={() =>
                void everywhere.run('send', async () => {
                  await api('sessions', { method: 'DELETE' })
                  everywhere.say('send', t.account.security.everywhereDone)
                })
              }
            >
              <Icon name="logout" />{t.account.security.everywhere}
            </button>
            {failed(everywhere)}
            {done(everywhere)}
          </div>
        </Sec>

        <Sec id="data" icon="shield" open={tab === 'data'} onOpen={pick}>
          <>
            <div className="card">
              <h2><Icon name="shield" />{t.privacy.title}</h2>
              <p className="muted small">{t.account.keptHint}</p>
              <Link to="/confidentialite" className="btn">{t.privacy.title}</Link>
            </div>
            <div className="card">
              <h2><Icon name="download" />{t.account.exportTitle}</h2>
              <p className="muted small">{t.account.exportHint}</p>
              <a className="btn" href="/api/export" download>{t.account.exportBtn}</a>
            </div>
            <ValidForm className="card" onSubmit={erase}>
              <h2><Icon name="trash" />{t.account.deleteTitle}</h2>
              {me.demo ? <p className="muted small">{t.account.demoNote}</p> : <p className="muted small">{t.account.deleteHint}</p>}
              {!me.demo && <label className="field"><span><Icon name="lock" />{t.account.password}</span><input className="input" name="password" type="password" required autoComplete="current-password" /></label>}
              <label className="check"><input type="checkbox" required /><span>{t.account.confirm}</span></label>
              {failed(erasing)}
              <button className="btn btn--danger" disabled={busy}>{busy ? t.auth.working : t.account.deleteBtn}</button>
            </ValidForm>
          </>
        </Sec>
      </div>
      <Credit />
    </>
  )
}
