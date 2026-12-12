import { request } from '../../api/client'

export type Role = 'WORKER' | 'DEVELOPER'
type Account = { id: string; username: string; email: string }
export type Profile = Account & { role: Role }
export type Credentials = { email: string; password: string }
type Registration = Credentials & { username: string }

export function registerAccount(body: Registration) {
  return request<{ user: Account }>('/auth/register', { method: 'POST', body })
}

export function loginAccount(body: Credentials) {
  return request<{ user: Account; accessToken: string }>('/auth/login', { method: 'POST', body })
}

export function getProfile(token: string) {
  return request<{ user: Profile }>('/auth/me', { token })
}

// The API verifies the token. Its expiration claim here only schedules local sign-out.
export function tokenExpiration(token: string): number | null {
  try {
    const [, payload] = token.split('.')
    const { exp } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
    return typeof exp === 'number' && Number.isFinite(exp) ? exp * 1000 : null
  } catch {
    return null
  }
}
