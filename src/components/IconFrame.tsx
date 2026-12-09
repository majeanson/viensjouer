import type { ReactNode } from 'react'

// The frame every icon is drawn in, and the one icon the first load needs (the crash card in ErrorBoundary).
// Apart from Icon.tsx so the whole set (~2 KB gzip) is not in the first download: it rides with the lazy pages,
// fetched in parallel with them.
export const ALERT = <><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" /><path d="M12 9v4M12 17h.01" /></>

export function IconFrame({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <svg className={`ico ${className}`} viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {children}
    </svg>
  )
}
