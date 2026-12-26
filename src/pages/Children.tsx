import { useState, type FormEvent } from 'react'
import { ValidForm } from '../components/ValidForm'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { K } from '../lib/query'
import { useLang, useT } from '../i18n'
import { ageLabel } from '../lib/format'
import { Face } from '../components/Face'
import { AvatarPicker } from '../components/AvatarPicker'
import { Why } from '../components/Why'
import { useDeferredRemove } from '../lib/toast'
import type { Child } from '../lib/types'
import { Loading } from '../components/Loading'
import { QueryError } from '../components/QueryError'
import { useAutosave } from '../lib/autosave'
import { SwipeRow } from '../components/SwipeRow'
import { Sheet } from '../components/Sheet'
import { EmptyState } from '../components/EmptyState'
import { Icon } from '../components/Icon'
import { PageHead } from '../components/PageHead'
import { Refusal } from '../components/Refusal'
import { PALETTE } from '../lib/palette'

// The same six colours the server hands out in turn (functions/api/children.ts).
const COLOURS = PALETTE

// Add · edit (name, birthdate, colour) · remove. One form for add and edit, like the
// families page: `editing` is 'new', a child, or closed.
export function Children({ embedded = false }: { embedded?: boolean }) {
  const t = useT()
  const { lang } = useLang()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: K.children, queryFn: () => api<{ children: Child[] }>('children') })
  const health = useQuery({ queryKey: ['health'], queryFn: () => api<{ photos: boolean }>('health'), staleTime: 60_000 })
  const [pending, setPending] = useState<Blob | null>(null)
  const [editing, setEditing] = useState<Child | 'new' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const invalidate = () => qc.invalidateQueries({ queryKey: K.children })

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ id?: string }>('children', { method: body.id ? 'PATCH' : 'POST', body }),
    onSuccess: async (r, body) => {
      // A face picked while adding goes up once the child exists. If it fails, the sheet closes all the same (the child IS saved,
      // a second « Enregistrer » would make a twin) and the page says the photo is missing.
      let missed = false
      if (!body.id && pending && r?.id) await api(`avatar?kind=child&id=${r.id}`, { method: 'POST', body: pending }).catch(() => { missed = true })
      setPending(null)
      setEditing(null)
      setErr(missed ? t.avatar.missed : null)
      void invalidate()
    },
    onMutate: () => setErr(null),
    onError: (e) => setErr(e.message),
  })
  const rm = useDeferredRemove()

  const cur = editing && editing !== 'new' ? editing : null

  const bodyOf = (form: HTMLFormElement) => {
    const f = new FormData(form)
    const birthdate = String(f.get('birthdate') ?? '')
    const body: Record<string, unknown> = { firstName: String(f.get('firstName') ?? ''), colour: String(f.get('colour') ?? COLOURS[0]), napStart: String(f.get('napStart') ?? '') || null, napEnd: String(f.get('napEnd') ?? '') || null }
    if (cur) {
      body.id = cur.id
      // An emptied date clears it; the endpoint reads `null` as "clear", absent as "keep".
      body.birthdate = birthdate || null
    } else if (birthdate) body.birthdate = birthdate
    return body
  }
  // A new child is saved with the button; an existing one saves itself as it is edited.
  const auto = useAutosave('child-form', async (f) => {
    await api('children', { method: 'PATCH', body: bodyOf(f) })
    void invalidate()
  })
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (cur) return void auto.flush()
    save.mutate(bodyOf(e.currentTarget))
  }

  const removeKid = (c: Child) => {
    setErr(null)
    rm.remove(c.id, t.undo.removed, async () => { await api('children', { method: 'DELETE', body: { id: c.id } }); void invalidate() })
  }
  const kids = rm.visible(q.data?.children ?? [])
  return (
    <>
      {embedded ? (
        <div className="row" style={{ margin: '1rem 0 0.5rem' }}>
          <h2 style={{ margin: 0 }}><Icon name="smile" />{t.children.title}</h2>
          <button type="button" className="btn btn--small btn--icon" aria-label={t.children.add} title={t.children.add} onClick={() => { setPending(null); setEditing('new') }}><Icon name="plus" /></button>
        </div>
      ) : <PageHead title={t.children.title} action={!editing && <button type="button" className="btn btn--primary btn--small" onClick={() => { setPending(null); setEditing('new') }}><Icon name="plus" />{t.children.add}</button>} />}
      {err && <Refusal err={err} />}
      {q.isLoading && <Loading />}
      {q.isError && !q.data && <QueryError error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && kids.length === 0 && !editing && <EmptyState>{t.children.empty}</EmptyState>}
      <div className="stack">
        {kids.map((c) => (
          <SwipeRow key={c.id} onLeft={() => removeKid(c)} onRight={() => { setPending(null); setEditing(c) }} leftLabel={t.children.remove} rightLabel={t.children.edit}>
          <div className="card row" style={{ marginBottom: 0 }}>
            <span className="cluster"><Face name={c.first_name} colour={c.colour} src={c.photo ? `/api/avatar/child/${c.id}?v=${c.photo}` : null} size="lg" /><strong>{c.first_name}</strong><span className="muted small">{ageLabel(c.birthdate, lang)}</span></span>
            <span className="cluster">
              <button className="btn btn--small btn--icon" aria-label={t.children.edit} title={t.children.edit} onClick={() => { setPending(null); setEditing(c) }}><Icon name="edit" /></button>
              <button className="btn btn--small btn--danger btn--icon" aria-label={t.children.remove} title={t.children.remove} onClick={() => removeKid(c)}><Icon name="trash" /></button>
            </span>
          </div>
          </SwipeRow>
        ))}
      </div>
      {editing ? (
        <Sheet title={cur ? cur.first_name : t.children.add} onBack={async () => { await auto.flush(); setPending(null); setEditing(null) }} formId={cur ? undefined : 'child-form'} saving={save.isPending} saveLabel={t.children.save} autosave={cur ? auto.state : undefined}>
        <ValidForm id="child-form" onSubmit={submit} onChange={cur ? auto.poke : undefined} key={cur?.id ?? 'new'}>
          <AvatarPicker
            name={cur?.first_name ?? ''}
            colour={cur?.colour}
            src={cur?.photo ? `/api/avatar/child/${cur.id}?v=${cur.photo}` : null}
            enabled={!!health.data?.photos}
            label={t.avatar.add}
            onPick={cur ? undefined : setPending}
            onUpload={cur ? async (blob) => { await api(`avatar?kind=child&id=${cur.id}`, { method: 'POST', body: blob }); setErr(null); await invalidate() } : undefined}
            onRemove={cur ? async () => { await api('avatar', { method: 'DELETE', body: { kind: 'child', id: cur.id } }); await invalidate() } : undefined}
          />
          <label className="field"><span><Icon name="smile" />{t.children.firstName}</span><input className="input" name="firstName" required maxLength={40} defaultValue={cur?.first_name} /></label>
          <label className="field"><span><Icon name="cake" />{t.children.birthdate}</span><input className="input" name="birthdate" type="date" defaultValue={cur?.birthdate ?? ''} /><Why k="childBirthdate" /></label>
          <details className="more" open={!!cur?.nap_start || !!cur?.nap_end} style={{ marginBottom: '0.75rem' }}>
            <summary>{t.encounters.moreOptions}</summary>
            <div>
              <div className="field">
                <span><Icon name="clock" />{t.children.nap}</span>
                <div className="when when--even">
                  <label className="field"><span>{t.children.napFrom}</span><input className="input" name="napStart" type="time" step={900} defaultValue={cur?.nap_start ?? ''} /></label>
                  <label className="field"><span>{t.children.napTo}</span><input className="input" name="napEnd" type="time" step={900} defaultValue={cur?.nap_end ?? ''} /></label>
                </div>
                <Why k="nap" />
              </div>
              <div className="field">
                <span><Icon name="palette" />{t.children.colour}</span>
                <div className="cluster" role="radiogroup" aria-label={t.children.colour}>
                  {COLOURS.map((col, i) => (
                    <label key={col} className="swatch" style={{ background: col }}>
                      <input type="radio" name="colour" value={col} defaultChecked={cur ? cur.colour === col : i === kids.length % COLOURS.length} />
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </details>
        </ValidForm>
        </Sheet>
      ) : null}
    </>
  )
}
