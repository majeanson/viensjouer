import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../i18n'
import type { Autosave } from '../lib/autosave'
import { Icon } from './Icon'
import { Refusal } from './Refusal'

// A real full-screen sheet for editing one thing (a friend, a child, a group): a bar with « Retour » on the left and the confirm button on
// the right, always in reach, and the form under it. The confirm button submits the form whose id is `formId` (so the form keeps its own
// submit handler and its required fields). Escape goes back. It sits above the page and its tab bar, and the page behind does not scroll.
// While a sheet is open the page behind is inert (no tab stop, no tap, hidden from a screen reader); several sheets can stack.
// With `autosave` (an existing thing, which saves itself) « Retour » and Escape close only when no failed save left something behind:
// otherwise the sheet stays, says why at the top, and offers to try again or to close without saving.
let openSheets = 0

export function Sheet({ title, onBack, formId, saving, saveLabel, autosave, children }: { title: string; onBack: () => void; formId?: string; saving?: boolean; saveLabel?: string; autosave?: Autosave; children: ReactNode }) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const level = useRef(0)
  // Focus goes into the sheet when it opens and comes back to what opened it when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    const root = document.getElementById('root')
    level.current = ++openSheets
    root?.setAttribute('inert', '')
    box.current?.focus()
    return () => {
      if (--openSheets === 0) root?.removeAttribute('inert')
      before?.focus?.()
    }
  }, [])
  const back = async () => { if (!autosave || (await autosave.leave())) onBack() }
  const refused = autosave?.refused
  const again = async (e: MouseEvent<HTMLButtonElement>) => {
    const button = e.currentTarget
    // Saved: this button goes away, and the focus it had stays in the sheet.
    if ((await autosave?.retry()) && [button, document.body].includes(document.activeElement as HTMLElement)) box.current?.focus({ preventScroll: true })
  }
  useEffect(() => {
    // Only the sheet on top: the one under it (the list of groups) would close too and take the form with it. The mark is for when
    // the top one is already gone by the time the other is told of the same key.
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || level.current !== openSheets) return
      e.preventDefault()
      void back()
    }
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', esc)
    return () => {
      document.body.style.overflow = prev
      document.removeEventListener('keydown', esc)
    }
  })
  // The scroll padding is for the bar on two lines (a long title at 320 px): what is scrolled into view stops under it, not behind it.
  return createPortal(
    <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} style={{ position: 'fixed', inset: 0, zIndex: 45, overflowY: 'auto', scrollPaddingTop: '1.5rem',background: 'var(--paper)', color: 'var(--ink)', outline: 'none' }}>
      <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', padding: '0.5rem max(var(--gutter), env(safe-area-inset-left))', background: 'var(--card)', borderBottom: '1px solid var(--line)' }}>
        <button type="button" className="btn" onClick={() => void back()}>← {t.encounters.back}</button>
        <strong style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</strong>
        {formId ? <button type="submit" form={formId} className="btn btn--primary" disabled={saving}><Icon name="check" />{saveLabel}</button> : <span className="muted small" role="status" style={{ minWidth: '4.5rem', textAlign: 'right' }}>{autosave?.state === 'saving' ? '…' : autosave?.state === 'saved' ? <><Icon name="check" />{t.profile.saved}</> : autosave?.state === 'error' && !refused ? t.common.error : ''}</span>}
      </div>
      <div style={{ maxWidth: '40rem', margin: '0 auto', padding: '1rem max(var(--gutter), env(safe-area-inset-left)) calc(2rem + env(safe-area-inset-bottom))' }}>
        {refused && (
          <div style={{ marginBottom: '1rem' }}>
            <Refusal key={refused.n} err={refused.err ?? t.common.error} />
            <div className="cluster" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="btn btn--small" onClick={(e) => void again(e)}>{t.common.tryAgain}</button>
              <button type="button" className="btn btn--small" onClick={() => { autosave?.forget(); onBack() }}>{t.common.closeUnsaved}</button>
            </div>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  )
}
