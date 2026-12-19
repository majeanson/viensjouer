// Session context. The server's cookie is the truth; this caches /api/auth/me.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api } from './api'

interface Me {
  signedIn: boolean
  email?: string
  displayName?: string
  household?: { id: string; name: string; tz: string } | null
  mail?: boolean
  demo?: boolean
  photo?: string | null
  soloHost?: boolean
  remindHost?: boolean
  notifyAnswers?: boolean
  weeklyDigest?: boolean
}

interface AuthState {
  loading: boolean
  me: Me
  // The last check threw (a timeout, a 5xx, no signal): `me` is the last known answer, not a sign-out.
  failed: boolean
  refresh: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState>({ loading: true, me: { signedIn: false }, failed: false, refresh: async () => {}, signOut: async () => {} })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [me, setMe] = useState<Me>({ signedIn: false })
  const [failed, setFailed] = useState(false)
  const qc = useQueryClient()

  // The server says signed-out with a 200 `{ signedIn: false }`, never with an error. A thrown error is « we do
  // not know », so the last known answer stays: treating it as a sign-out sent a parent with a valid cookie to the
  // login form on one blip, even mid-visit (Account refreshes after every save).
  const refresh = useCallback(async () => {
    try {
      setMe(await api<Me>('auth/me'))
      setFailed(false)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  const signOut = useCallback(async () => {
    try {
      await api('auth/logout', { method: 'POST' })
    } finally {
      qc.clear()
      setMe({ signedIn: false })
      setFailed(false)
    }
  }, [qc])

  useEffect(() => {
    void refresh()
  }, [refresh])

  return <AuthContext.Provider value={{ loading, me, failed, refresh, signOut }}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
