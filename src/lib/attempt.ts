import { useState } from 'react'
import { useT } from '../i18n'
import { ApiError } from './api'

// Several small actions in one place (a circle's rows, the open links): each says how it went beside its own control. `area` names
// that control. Not a useMutation: with the phone offline it would wait without a word and act later, instead of failing now.
export function useAttempt() {
  const t = useT()
  const [busy, setBusy] = useState<readonly string[]>([])
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [note, setNote] = useState<{ area: string; text: string } | null>(null)
  // A new attempt takes the old words away, so the same refusal twice is announced twice.
  const clear = () => {
    setErrs({})
    setNote(null)
  }
  const fail = (area: string, text: string) => setErrs((m) => ({ ...m, [area]: text }))
  return {
    clear,
    // For a check made on the page, before anything is sent: said in the same place as a refusal.
    fail,
    say: (area: string, text: string) => setNote({ area, text }),
    busy: (area: string) => busy.includes(area),
    err: (area: string): string | undefined => errs[area],
    note: (area: string) => (note?.area === area ? note.text : undefined),
    async run(area: string, job: () => Promise<unknown>) {
      clear()
      setBusy((b) => [...b, area])
      try {
        await job()
      } catch (e) {
        // The server's own sentence, or ours when it never answered. A « Copié » said meanwhile by that control gives way to it.
        fail(area, e instanceof ApiError ? e.message : t.common.error)
        setNote((n) => (n?.area === area ? null : n))
      } finally {
        setBusy((b) => b.filter((a) => a !== area))
      }
    },
  }
}
