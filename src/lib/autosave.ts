import { useEffect, useRef, useState } from 'react'
import { ApiError } from './api'

type SaveState = 'idle' | 'saving' | 'saved' | 'error'
export type Autosave = ReturnType<typeof useAutosave>

// An existing thing is edited with no « Enregistrer »: a moment after the last change the form is saved as it stands (only when it is
// valid), and « Retour » saves what is waiting before it closes. `poke` is called on every change (a form's onChange, or by hand for
// a control that is not a field). `run` always sees the latest state, whichever render it was made in.
// `flush` sends what is waiting and answers false when a save that FAILED left something behind (an invalid form is not sent, and does
// not count). A sheet closes through `leave`, which also forgets the form once it may close, or `forget` to close without saving.
// `refused` is that failure for the page to say (`err` null: the server never answered); `n` grows each time it was asked for again.
// Changes are counted and saves go one at a time: an older one that ends late says nothing of newer typing, and never lands on top of it.
export function useAutosave(formId: string, run: (form: HTMLFormElement) => Promise<unknown>, delay = 700) {
  const [state, setState] = useState<SaveState>('idle')
  const [refused, setRefused] = useState<{ err: string | null; n: number } | null>(null)
  const latest = useRef(run)
  latest.current = run
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const edits = useRef(0)
  const saved = useRef(0)
  // The last failure that no later save made up for, and which change it was sending.
  const failure = useRef<{ at: number; err: string | null } | null>(null)
  const flight = useRef<Promise<void> | undefined>(undefined)
  // One per opened form: an answer that comes after the form was left is nobody's news.
  const session = useRef(0)

  const form = () => {
    const f = document.getElementById(formId)
    return f instanceof HTMLFormElement ? f : null
  }
  const stopTimer = () => {
    clearTimeout(timer.current)
    timer.current = undefined
  }
  const send = async (f: HTMLFormElement) => {
    const at = edits.current
    const mine = session.current
    setState('saving')
    try {
      await latest.current(f)
      if (mine !== session.current) return
      saved.current = at
      failure.current = null
      setRefused(null)
    } catch (e) {
      if (mine !== session.current) return
      const err = e instanceof ApiError ? e.message : null
      failure.current = { at, err }
      setRefused((r) => r && { ...r, err })
    }
    if (at === edits.current) setState(failure.current ? 'error' : 'saved')
  }
  // Goes on until the last change is saved, was refused, or cannot be sent. `now` does not wait for a pause in the typing.
  const settle = async (now: boolean) => {
    const mine = session.current
    while (mine === session.current && edits.current !== saved.current) {
      if (now) stopTimer()
      else if (timer.current) return // typed again meanwhile: that change has its own turn
      if (flight.current) {
        await flight.current
        continue
      }
      const f = form()
      if (failure.current?.at === edits.current || !f?.checkValidity()) return
      flight.current = send(f).finally(() => { flight.current = undefined })
    }
  }
  const poke = () => {
    stopTimer()
    edits.current++
    setState('idle')
    timer.current = setTimeout(() => {
      timer.current = undefined
      void settle(false)
    }, delay)
  }
  const flush = async () => {
    // Asked for on purpose: what failed before is tried again, but not what is failing right now.
    if (!flight.current && failure.current) failure.current.at = -1
    await settle(true)
    const f = failure.current
    if (f) setRefused((r) => ({ err: f.err, n: (r?.n ?? 0) + 1 }))
    return !f
  }
  const retry = async () => {
    const f = form()
    if (!f || f.checkValidity()) return flush()
    f.requestSubmit() // nothing can leave: the form says which field is wrong
    return false
  }
  const forget = () => {
    stopTimer()
    session.current++
    saved.current = edits.current
    failure.current = null
    setState('idle')
    setRefused(null)
  }
  const leave = async () => {
    const mine = session.current
    // Already left meanwhile (a second tap, or « Fermer sans enregistrer »): what is open now is not ours to close.
    if (!(await flush()) || mine !== session.current) return false
    forget()
    return true
  }
  useEffect(
    () => () => {
      clearTimeout(timer.current)
      session.current++
    },
    [],
  )
  return { state, refused, poke, flush, retry, forget, leave }
}
