import { useLayoutEffect, useRef } from 'react'

// A failed action, said beside the control that failed. It opens the folds that hold it (one may have been closed while the
// request was away) and comes into view if it landed off the screen. Draw it only while there is an error: it works on mount.
export function Refusal({ err }: { err: string }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    for (let d = box.current?.closest('details'); d; d = d.parentElement?.closest('details')) d.open = true
    box.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  // The scroll margin keeps it clear of the header above and of the phone's tabs below; the full basis gives it its own line in a cluster.
  return <div ref={box} className="notice notice--err" role="alert" style={{ marginTop: '0.75rem', flexBasis: '100%', scrollMargin: '5rem 0 6rem' }}>{err}</div>
}
