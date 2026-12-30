import { useState, type FormEvent } from 'react'
import { ValidForm } from '../components/ValidForm'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../lib/api'
import { K } from '../lib/query'
import { useLang, useT } from '../i18n'
import { ageLabel, whenShort } from '../lib/format'
import { colourOf } from '../lib/palette'
import { useAttempt } from '../lib/attempt'
import { useAutosave } from '../lib/autosave'
import { SwipeRow } from '../components/SwipeRow'
import { Children } from './Children'
import { Sheet } from '../components/Sheet'
import { Face } from '../components/Face'
import { WhyMany } from '../components/WhyMany'
import { Why } from '../components/Why'
import { ImportFriends } from '../components/ImportFriends'
import { InvitedBy } from '../components/InvitedBy'
import { CircleInvite } from '../components/CircleInvite'
import { Groups } from '../components/Groups'
import { SharedCircles } from '../components/SharedCircles'
import { useDeferredRemove } from '../lib/toast'
import type { Family, Group } from '../lib/types'
import { Icon, type IconName } from '../components/Icon'
import { EmptyState } from '../components/EmptyState'
import { PageHead } from '../components/PageHead'
import { QueryError } from '../components/QueryError'
import { Refusal } from '../components/Refusal'

interface Linked {
  linkId: string
  otherHousehold: string
  childName: string | null
  parentName: string | null
  lastAt: number | null
  nextAt: number | null
}
interface CircleData {
  children: { child: { id: string }; linked: Linked[] }[]
}

interface Past {
  id: string
  title: string
  startsAt: number
  place: string | null
}

// « Déjà ensemble » — the last few rencontres this family came to, opened on demand. Dates and places only: never
// how often, never who is ahead. « Refaire pareil » starts from any of them.
function Together({ familyId }: { familyId: string }) {
  const t = useT()
  const { lang } = useLang()
  const [open, setOpen] = useState(false)
  const q = useQuery({ queryKey: ['family-history', familyId], queryFn: () => api<{ past: Past[]; next: { id: string; startsAt: number } | null }>(`family-history?id=${familyId}`), enabled: open })
  return (
    <details className="fold" onToggle={(e) => setOpen(e.currentTarget.open)} style={{ marginTop: '0.25rem' }}>
      <summary><span><Icon name="calendar" />{t.friends.together}</span></summary>
      <div>
        {q.data?.next && <p className="small" style={{ margin: '0.25rem 0' }}>{whenShort(q.data.next.startsAt, lang)} <Link to={`/rencontres/${q.data.next.id}/cartes?family=${familyId}`} className="btn btn--small"><Icon name="note" />{t.friends.printCard}</Link></p>}
        {q.data && q.data.past.length === 0 && <p className="muted small">{t.friends.togetherNone}</p>}
        {q.data?.past.map((p) => (
          <p key={p.id} className="small" style={{ margin: '0.25rem 0' }}>
            {whenShort(p.startsAt, lang)} · {p.title}{p.place ? ` · ${p.place}` : ''} <Link to={`/rencontres/nouvelle?from=${p.id}`} className="btn btn--small">{t.form.again}</Link>
          </p>
        ))}
      </div>
    </details>
  )
}

// « Amis » — ONE list. Every family you invite, with the groups it belongs to as small tags and a
// « Sur Viens jouer » badge when their parents have an account (with the last and next date, never how
// often). Add by hand here, or let a reply fill it. Groups fold underneath.
export function Friends() {
  const t = useT()
  const { lang } = useLang()
  const qc = useQueryClient()
  const rm = useDeferredRemove()
  const cutRm = useDeferredRemove()
  const q = useQuery({ queryKey: K.families, queryFn: () => api<{ families: Family[] }>('families') })
  const grp = useQuery({ queryKey: K.groups, queryFn: () => api<{ groups: Group[] }>('groups') })
  const circle = useQuery({ queryKey: K.circle, queryFn: () => api<CircleData>('circle') })
  const [editing, setEditing] = useState<Family | 'new' | null>(null)
  // « Importer une liste » can be opened straight from the first-steps card (/amis?importer=1).
  const [params] = useSearchParams()
  const [importing, setImporting] = useState(params.get('importer') === '1')
  const act = useAttempt()
  const [groupsOpen, setGroupsOpen] = useState(false)
  const invalidate = () => qc.invalidateQueries({ queryKey: K.families })

  const add = (body: Record<string, string | null>) =>
    act.run('add', async () => {
      await api('families', { method: 'POST', body })
      setEditing(null)
      void invalidate()
    })

  const bodyOf = (f: HTMLFormElement) => {
    const body = Object.fromEntries(new FormData(f).entries()) as Record<string, string | null>
    if (body.childBirthdate === '') body.childBirthdate = null
    return body
  }
  // A new family is saved with the button; an existing one saves itself as it is edited.
  const auto = useAutosave('friend-form', async (f) => {
    if (!cur) return
    await api('families', { method: 'PATCH', body: { ...bodyOf(f), id: cur.id } })
    void invalidate()
  })
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (cur) return void auto.flush()
    void add(bodyOf(e.currentTarget))
  }

  const fams = rm.visible(q.data?.families ?? [])
  const groups = grp.data?.groups ?? []
  const linked = (circle.data?.children ?? []).flatMap((c) => c.linked).filter((l) => !cutRm.hidden.has(l.linkId))
  const byHh = new Map(linked.map((l) => [l.otherHousehold, l]))
  const known = new Set(fams.map((f) => f.linked_household_id).filter(Boolean))
  // With my own list unread, every linked family would look like one that is missing from it.
  const others = q.data ? linked.filter((l) => !known.has(l.otherHousehold)) : []
  const tagsOf = (id: string) => groups.filter((g) => g.families.includes(id))
  const cur = editing && editing !== 'new' ? editing : null
  // A refused add is said in the open sheet, which covers the page; on the page only if the sheet was closed before the answer came.
  // The open importer says its own, by its button.
  const err = act.err('add') ?? (importing ? undefined : act.err('import'))
  const refused = err && <Refusal err={err} />
  const open = (f: Family | 'new') => {
    act.clear()
    setEditing(f)
  }

  const remove = (f: Family) => rm.remove(f.id, t.undo.removed, async () => { await api('families', { method: 'DELETE', body: { id: f.id } }); void invalidate() })
  const cutLink = (l: Linked) =>
    cutRm.remove(l.linkId, t.undo.cut, async () => {
      await api('circle', { method: 'DELETE', body: { linkId: l.linkId } })
      void qc.invalidateQueries({ queryKey: K.circle })
      void qc.invalidateQueries({ queryKey: K.families })
    })
  const dates = (l: Linked) => (l.nextAt ? `${t.circle.next} ${whenShort(l.nextAt, lang)}` : l.lastAt ? `${t.circle.last} ${whenShort(l.lastAt, lang)}` : null)

  return (
    <>
      <PageHead title={t.friends.title} action={!editing && !importing && <button type="button" className="btn btn--primary btn--small" onClick={() => open('new')}><Icon name="plus" />{t.families.add}</button>} />
      <Children />
      <div className="row" style={{ margin: '1.5rem 0 0.5rem' }}>
        <h2 style={{ margin: 0 }}><Icon name="users" />{t.friends.mine}</h2>
        <button type="button" className="btn btn--small btn--icon" aria-label={`${t.friends.groupsFold}${groups.length > 0 ? ` (${groups.length})` : ''}`} title={t.friends.groupsFold} onClick={() => setGroupsOpen(true)}><Icon name="tag" /></button>
      </div>
      {q.isError && !q.data && <QueryError error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && fams.length === 0 && <p className="muted small">{t.friends.hint}</p>}
      {!editing && !importing && refused}

      {(editing || importing) && (
        <Sheet title={cur ? cur.child_first_name : t.families.add} onBack={() => { if (!cur) act.clear(); setEditing(null); setImporting(false) }} formId={editing && !cur ? 'friend-form' : undefined} saving={act.busy('add')} saveLabel={t.families.save} autosave={cur ? auto : undefined}>
          {!cur && (
            <div className="seg" role="tablist" style={{ marginBottom: '1rem' }}>
              <button type="button" role="tab" aria-selected={!importing} className={`btn ${!importing ? 'btn--on' : ''}`} onClick={() => { setImporting(false); open('new') }}>{t.families.add}</button>
              <button type="button" role="tab" aria-selected={importing} className={`btn ${importing ? 'btn--on' : ''}`} onClick={() => { act.clear(); setEditing(null); setImporting(true) }}>{t.families.importOpen}</button>
            </div>
          )}
          {!cur && refused}
          {importing && <ImportFriends act={act} onClose={() => { act.clear(); setImporting(false) }} />}
          {editing && (
          <ValidForm id="friend-form" onSubmit={submit} onChange={cur ? auto.poke : undefined} key={cur?.id ?? 'new'}>
            <label className="field"><span><Icon name="smile" />{t.families.childFirstName}</span><input className="input" name="childFirstName" required maxLength={40} defaultValue={cur?.child_first_name} /></label>
            <label className="field"><span><Icon name="user" />{t.families.parentName}</span><input className="input" name="parentName" required maxLength={60} defaultValue={cur?.parent_name} /></label>
            <label className="field"><span><Icon name="mail" />{t.families.email}</span><input className="input" name="email" type="email" defaultValue={cur?.email ?? ''} /></label>
            <label className="field"><span><Icon name="cake" />{t.families.birthdate}</span><input className="input" name="childBirthdate" type="date" defaultValue={cur?.child_birthdate ?? ''} /></label>
            <label className="field"><span><Icon name="phone" />{t.families.phone}</span><input className="input" name="phone" type="tel" defaultValue={cur?.phone ?? ''} /></label>
            <div className="field">
              <span><Icon name="clock" />{t.children.nap}</span>
              <div className="when when--even">
                <label className="field"><span>{t.children.napFrom}</span><input className="input" name="napStart" type="time" step={900} defaultValue={cur?.nap_start ?? ''} /></label>
                <label className="field"><span>{t.children.napTo}</span><input className="input" name="napEnd" type="time" step={900} defaultValue={cur?.nap_end ?? ''} /></label>
              </div>
              <Why k="nap" />
            </div>
            <label className="field"><span><Icon name="alert" />{t.families.allergies}</span><input className="input" name="allergies" maxLength={300} defaultValue={cur?.allergies ?? ''} /></label>
            <label className="field"><span><Icon name="note" />{t.families.notes}</span><input className="input" name="notes" maxLength={1000} defaultValue={cur?.notes ?? ''} /></label>
            <WhyMany
              items={[
                [t.families.email, 'friendEmail'],
                [t.families.birthdate, 'friendBirthdate'],
                [t.families.phone, 'phone'],
                [t.families.allergies, 'allergies'],
                [t.families.notes, 'notes'],
              ]}
            />
          </ValidForm>
          )}
        </Sheet>
      )}

      {!editing && !importing && <InvitedBy />}
      {q.data && fams.length === 0 && !editing && <EmptyState>{t.families.empty}</EmptyState>}
      <div className="stack">
        {fams.map((f) => {
          const l = f.linked_household_id ? byHh.get(f.linked_household_id) : undefined
          const tags = tagsOf(f.id)
          const info: [IconName, string | null][] = [
            ['mail', f.email],
            ['phone', f.phone],
            ['alert', f.allergies ? `${t.families.allergies} : ${f.allergies}` : null],
            ['note', f.notes],
            ['calendar', l ? dates(l) : null],
          ]
          const age = ageLabel(f.child_birthdate, lang)
          return (
            <SwipeRow key={f.id} onLeft={() => remove(f)} onRight={() => open(f)} leftLabel={t.families.remove} rightLabel={t.encounters.edit}>
            <details className="card friend" style={{ marginBottom: 0 }}>
              <summary>
                <Face name={f.child_first_name} colour={colourOf(f.child_first_name)} size="lg" />
                <span className="friend__who">
                  <strong>{f.child_first_name}{f.email_bounced_at && <span className="chip chip--cancelled" style={{ marginLeft: '0.5rem' }}>{t.families.bounced}</span>}</strong>
                  <span className="muted small">{[f.parent_name, age].filter(Boolean).join(' · ')}</span>
                </span>
              </summary>
              <div className="stack" style={{ marginTop: '0.75rem' }}>
                {(tags.length > 0 || l || f.mail_stopped_at) && (
                  <div className="cluster">
                    {tags.map((g) => <span key={g.id} className="chip chip--kind">{g.name}</span>)}
                    {l && <span className="chip chip--yes">{t.friends.onApp}</span>}
                    {f.mail_stopped_at && <span className="chip">{t.families.stopped}</span>}
                  </div>
                )}
                {f.email_bounced_at && <p className="small" style={{ margin: 0 }}>{t.families.bouncedHint}</p>}
                <ul className="meta">
                  {info.filter(([, v]) => v).map(([icon, v]) => <li key={icon}><Icon name={icon} />{v}</li>)}
                  {info.every(([, v]) => !v) && <li className="muted small">{t.friends.noDetails}</li>}
                </ul>
                <div className="cluster">
                  <button className="btn btn--small btn--icon" aria-label={t.encounters.edit} title={t.encounters.edit} onClick={() => open(f)}><Icon name="edit" /></button>
                  <button className="btn btn--small btn--danger btn--icon" aria-label={t.families.remove} title={t.families.remove} onClick={() => remove(f)}><Icon name="trash" /></button>
                  {l && <button className="btn btn--small btn--danger" onClick={() => cutLink(l)}>{t.friends.cutLink}</button>}
                </div>
                <Together familyId={f.id} />
                {!f.linked_household_id && <CircleInvite family={f} />}
              </div>
            </details>
            </SwipeRow>
          )
        })}
      </div>

      {others.length > 0 && (
        <section style={{ marginTop: '1rem' }}>
          <h2><Icon name="users" />{t.friends.othersTitle}</h2>
          <p className="muted small">{t.friends.othersHint}</p>
          {others.map((l) => (
            <div key={l.linkId} className="card row">
              <span><strong>{l.childName}</strong> <span className="muted small">· {l.parentName} {dates(l) ? `· ${dates(l)}` : ''}</span></span>
              <button className="btn btn--small btn--danger" onClick={() => cutLink(l)}>{t.circle.cut}</button>
            </div>
          ))}
        </section>
      )}

      {!editing && !importing && q.data && <SharedCircles families={fams} />}

      {groupsOpen && (
        <Sheet title={t.friends.groupsFold} onBack={() => setGroupsOpen(false)}>
          <Groups families={q.data?.families ?? []} />
        </Sheet>
      )}
    </>
  )
}
