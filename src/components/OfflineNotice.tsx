import { useEffect, useState } from 'react'
import { useT } from '../i18n'

// « Hors ligne »: the pages talk to the server all day, so say so instead of letting taps seem to do nothing.
// Its own file, not beside ErrorBoundary: only the lazy Shell and Reply show it, so it stays out of the first load.
function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    addEventListener('online', up)
    addEventListener('offline', down)
    return () => {
      removeEventListener('online', up)
      removeEventListener('offline', down)
    }
  }, [])
  return online
}

export function OfflineNotice() {
  const t = useT()
  const online = useOnline()
  if (online) return null
  return (
    <div className="notice notice--err" role="status">
      {t.common.offline}
    </div>
  )
}
