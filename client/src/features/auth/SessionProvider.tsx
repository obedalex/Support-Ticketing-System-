import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { getProfile, loginAccount, tokenExpiration } from './api'
import type { Credentials } from './api'
import { SessionContext } from './session'
import type { Session } from './session'

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [session, setSession] = useState<Session | null>(null)
  const current = useRef<Session | null>(null)
  const attempt = useRef(0)

  const isCurrent = useCallback((id: number) => current.current?.id === id, [])
  const endSession = useCallback((id: number) => {
    if (!isCurrent(id)) return
    attempt.current += 1
    current.current = null
    setSession(null)
    void queryClient.cancelQueries()
    queryClient.clear()
  }, [isCurrent, queryClient])

  async function signIn(credentials: Credentials) {
    const id = ++attempt.current
    const { accessToken } = await loginAccount(credentials)
    const expiresAt = tokenExpiration(accessToken)
    if (expiresAt === null || expiresAt <= Date.now()) {
      throw new Error('The access token has expired. Sign in again.')
    }
    const { user } = await getProfile(accessToken)
    if (attempt.current !== id) return
    if (expiresAt <= Date.now()) throw new Error('The access token has expired. Sign in again.')
    const nextSession = { id, token: accessToken, expiresAt, user }
    current.current = nextSession
    setSession(nextSession)
  }

  useEffect(() => {
    if (!session) return
    const timer = window.setTimeout(() => endSession(session.id), Math.max(0, session.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [endSession, session])

  return (
    <SessionContext.Provider value={{ session, signIn, endSession, isCurrent }}>
      {children}
    </SessionContext.Provider>
  )
}
