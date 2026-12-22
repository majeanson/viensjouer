import { useState } from 'react'
import { flushSync } from 'react-dom'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '../lib/api'
import { K } from '../lib/query'
import { useT } from '../i18n'
import { Why } from './Why'
import type { Family, Group, SharedCircle } from '../lib/types'
import { Icon } from './Icon'

// « Qui inviter ? » — the families as checkboxes, with the host's groups on top as one-tap
// shortcuts, and « Nouvelle famille » INLINE: a first-time host has an empty book, and must
// never have to leave the form to add the first friend. Two first names are enough; the email
// is optional (without it the host copies the link). The new family is ticked on the spot.
// Controlled: the parent owns the Set. Shared by the new-rencontre form and the windows.
// Shared circles (when given): one button picks the whole circle, like a group; members who are not in my book are listed under the
// circle's name with first names only. A member who is also in my book is ticked through my own entry (the server says which).
// `loaded` false (still loading, or the read failed): the book is unknown, so nothing says it is empty.
export function FamilyPicker({ families, groups, circles = [], selected, onChange, loaded = true }: { families: Family[]; groups: Group[]; circles?: SharedCircle[]; selected: Set<string>; onChange: (s: Set<string>) => void; loaded?: boolean }) {
  const t = useT()
  const qc = useQueryClient()
  // Open by itself only for a host whose book is EMPTY once it has loaded (never while it is still loading).
  const [choice, setAdding] = useState<boolean | null>(null)
  const adding = choice ?? (loaded && families.length === 0)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const toggle = (id: string) => {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    onChange(next)
  }
  const inBook = new Set(families.map((f) => f.id))
  const circleIds = (c: SharedCircle) => c.members.map((m) => m.familyId).filter((id): id is string => !!id)
  const shownOnce = new Set<string>()
  const toggleGroup = (g: Group) => {
    const members = g.families.filter((id) => families.some((f) => f.id === id))
    const all = members.length > 0 && members.every((id) => selected.has(id))
    const next = new Set(selected)
    for (const id of members) {
      if (all) next.delete(id)
      else next.add(id)
    }
    onChange(next)
  }

  async function create(box: HTMLElement) {
    const val = (n: string) => (box.querySelector<HTMLInputElement>(`[name=${n}]`)?.value ?? '').trim()
    const childFirstName = val('childFirstName')
    const parentName = val('parentName')
    // Flushed: this check can fail again at once, and an alert that never left the page is not announced twice.
    flushSync(() => setErr(null))
    if (!childFirstName || !parentName) {
      setErr(t.families.bothNames)
      return
    }
    setBusy(true)
    try {
      const body: Record<string, string> = { childFirstName, parentName }
      if (val('email')) body.email = val('email')
      const r = await api<{ id: string }>('families', { method: 'POST', body })
      await qc.invalidateQueries({ queryKey: K.families })
      onChange(new Set([...selected, r.id]))
      box.querySelectorAll('input').forEach((i) => (i.value = ''))
      setAdding(false)
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : t.common.error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      {groups.length > 0 && (
        <div className="cluster" style={{ marginBottom: '0.5rem' }}>
          {groups.map((g) => {
            const on = g.families.length > 0 && g.families.every((id) => selected.has(id))
            return <button type="button" key={g.id} className={`btn ${on ? 'btn--on' : ''}`} onClick={() => toggleGroup(g)}>{g.name}</button>
          })}
        </div>
      )}
      {families.map((f) => (
        <label key={f.id} className="check">
          <input type="checkbox" checked={selected.has(f.id)} onChange={() => toggle(f.id)} />
          <span><strong>{f.child_first_name}</strong> <span className="muted small">· {f.parent_name}</span></span>
        </label>
      ))}
      {loaded && families.length === 0 && circles.length === 0 && <p className="muted">{t.encounters.noFamilies}</p>}
      {circles.map((c) => {
        const ids = circleIds(c)
        if (!ids.length) return null
        const on = ids.every((id) => selected.has(id))
        const extra = c.members.filter((m) => m.familyId && !inBook.has(m.familyId) && !shownOnce.has(m.familyId))
        for (const m of extra) shownOnce.add(m.familyId!)
        return (
          <div key={c.id} role="group" aria-label={t.shared.inPicker(c.name)} style={{ marginTop: '0.75rem' }}>
            <button type="button" className={`btn btn--small ${on ? 'btn--on' : ''}`} onClick={() => {
              const next = new Set(selected)
              for (const id of ids) {
                if (on) next.delete(id)
                else next.add(id)
              }
              onChange(next)
            }}><Icon name="users" />{t.shared.inPicker(c.name)}</button>
            {extra.map((m) => (
              <label key={m.key} className="check">
                <input type="checkbox" checked={selected.has(m.familyId!)} onChange={() => toggle(m.familyId!)} />
                <span><strong>{m.childName}</strong> <span className="muted small">· {m.parentName}</span></span>
              </label>
            ))}
          </div>
        )
      })}

      {adding ? (
        <div role="group" aria-label={t.families.add} className="card" style={{ marginTop: '0.5rem', background: 'var(--paper)' }} onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); void create(e.currentTarget) } }}>
          <h3><Icon name="users" />{t.families.add}</h3>
          <label className="field"><span><Icon name="smile" />{t.families.childFirstName}</span><input className="input" name="childFirstName" maxLength={40} autoComplete="off" /></label>
          <label className="field"><span><Icon name="user" />{t.families.parentName}</span><input className="input" name="parentName" maxLength={60} autoComplete="off" /></label>
          <label className="field"><span><Icon name="mail" />{t.families.email}</span><input className="input" name="email" type="email" autoComplete="off" /><Why k="friendEmail" /></label>
          <p className="muted small">{t.share.noEmailHint}</p>
          {err && <div className="notice notice--err" role="alert">{err}</div>}
          <div className="cluster">
            <button type="button" className="btn btn--primary" disabled={busy} onClick={(e) => void create((e.currentTarget.closest('[role=group]') as HTMLElement))}>{t.families.addAndPick}</button>
            {families.length > 0 && <button type="button" className="btn" onClick={() => setAdding(false)}>{t.encounters.back}</button>}
          </div>
        </div>
      ) : (
        <button type="button" className="btn btn--small" style={{ marginTop: '0.5rem' }} onClick={() => setAdding(true)}>{t.families.add}</button>
      )}
    </div>
  )
}
