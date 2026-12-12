import { createContext, useContext } from 'react'
import type { Credentials, Profile } from './api'

export type Session = { id: number; token: string; expiresAt: number; user: Profile }

type SessionContextValue = {
  session: Session | null
  signIn: (credentials: Credentials) => Promise<void>
  endSession: (id: number) => void
  isCurrent: (id: number) => boolean
}

export const SessionContext = createContext<SessionContextValue | null>(null)

export function useSession() {
  const context = useContext(SessionContext)
  if (!context) throw new Error('SessionProvider is required.')
  return context
}
