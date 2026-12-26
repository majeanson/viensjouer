import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useT } from '../i18n'
import { ApiError } from './api'

// One calm undo bar instead of a browser confirm(). Two shapes:
//   - done(text, undo): the thing already happened; « Annuler » reverses it.
//   - later(text, commit, restore): nothing has happened yet; the write runs after a few seconds unless undone.
//     The provider lives above the router, so navigating away does not cancel it, and leaving the page
//     (or closing the tab) flushes it rather than losing it. `restore` brings the item back, on « Annuler » and
//     when the write fails; the failure is said here, once, so a caller never reports it itself.
interface Item {
  id: number
  text: string
  undo?: () => void
}
interface Api {
  done: (text: string, undo: () => void) => void
  later: (text: string, commit: () => Promise<unknown> | void, restore?: () => void) => void
}

const Ctx = createContext<Api>({ done: () => {}, later: () => {} })
export const useToast = () => useContext(Ctx)

export const UNDO_MS = 6000
const FAILED_MS = 8000

export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useT()
  const [items, setItems] = useState<Item[]>([])
  const seq = useRef(0)
  const pending = useRef(new Map<number, { timer: ReturnType<typeof setTimeout>; run: () => Promise<void> }>())

  const drop = useCallback((id: number) => setItems((l) => l.filter((x) => x.id !== id)), [])

  const done = useCallback(
    (text: string, undo: () => void) => {
      const id = ++seq.current
      setItems((l) => [...l.slice(-2), { id, text, undo: () => { undo(); drop(id) } }])
      setTimeout(() => drop(id), UNDO_MS)
    },
    [drop],
  )

  const later = useCallback(
    (text: string, commit: () => Promise<unknown> | void, restore?: () => void) => {
      const id = ++seq.current
      const run = async () => {
        try {
          await commit()
        } catch (e) {
          restore?.()
          throw e
        }
      }
      const timer = setTimeout(() => {
        pending.current.delete(id)
        drop(id)
        run().catch((e: unknown) => {
          const failed = ++seq.current
          // The server's own sentence, or ours when it never answered (the browser's « Failed to fetch » is not for a parent).
          setItems((l) => [...l.slice(-2), { id: failed, text: e instanceof ApiError ? e.message : t.common.error }])
          setTimeout(() => drop(failed), FAILED_MS)
        })
      }, UNDO_MS)
      pending.current.set(id, { timer, run })
      setItems((l) => [
        ...l.slice(-2),
        {
          id,
          text,
          undo: () => {
            const p = pending.current.get(id)
            if (p) clearTimeout(p.timer)
            pending.current.delete(id)
            restore?.()
            drop(id)
          },
        },
      ])
    },
    [drop, t],
  )

  // Closing the tab inside the window must not drop the write the person asked for. Nobody is left to read a failure.
  useEffect(() => {
    const flush = () => {
      for (const [id, p] of pending.current) {
        clearTimeout(p.timer)
        p.run().catch(() => {})
        pending.current.delete(id)
      }
    }
    addEventListener('pagehide', flush)
    return () => removeEventListener('pagehide', flush)
  }, [])

  const api = useMemo(() => ({ done, later }), [done, later])
  return (
    <Ctx.Provider value={api}>
      {children}
      {/* A bar is read once, when it appears: not atomic (a new one would re-read the others), and no role="alert" inside. */}
      <div className="toasts" role="status" aria-live="polite" aria-atomic="false">
        {items.map((i) => (
          <div key={i.id} className="toast">
            <span>{i.text}</span>
            {i.undo && <button className="linkbtn" onClick={i.undo}>{t.undo.undo}</button>}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

// Hide a row at once, delete it for real after the undo window. `show` brings it back (`later` runs it on a failure too).
export function useDeferredRemove() {
  const toast = useToast()
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const remove = (id: string, text: string, commit: () => Promise<unknown>) => {
    setHidden((s) => new Set(s).add(id))
    const show = () => setHidden((s) => { const n = new Set(s); n.delete(id); return n })
    toast.later(text, async () => { await commit(); show() }, show)
  }
  return { hidden, remove, visible: <T extends { id: string }>(rows: T[]) => rows.filter((r) => !hidden.has(r.id)) }
}
