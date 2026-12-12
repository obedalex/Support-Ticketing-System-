import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { errorMessage } from '../../api/client'
import { registerAccount } from './api'
import { useSession } from './session'

export function AuthRoute({ mode }: { mode: 'login' | 'register' }) {
  const { session, signIn } = useSession()
  const location = useLocation()
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const registering = mode === 'register'
  const returnPath = location.state?.returnPath
  const destination = typeof returnPath === 'string' && /^\/tickets(?:[/?]|$)/.test(returnPath)
    ? returnPath : '/tickets'
  if (session) return <Navigate to={destination} replace />

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '').trim()
    const password = String(form.get('password') ?? '')
    setError('')
    setPending(true)
    try {
      if (registering) {
        await registerAccount({ email, password, username: String(form.get('username') ?? '').trim() })
        navigate('/login', { replace: true, state: { returnPath: destination } })
      } else {
        await signIn({ email, password })
      }
    } catch (error) {
      setError(errorMessage(error))
    } finally {
      setPending(false)
    }
  }

  return (
    <main>
      <h1>{registering ? 'Register' : 'Sign in'}</h1>
      <form onSubmit={submit}>
        {registering && <p><label>Username <input name="username" autoComplete="username" required /></label></p>}
        <p><label>Email <input name="email" type="email" autoComplete="email" required /></label></p>
        <p><label>Password <input name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} required /></label></p>
        <button disabled={pending}>{pending ? 'Please wait…' : registering ? 'Register' : 'Sign in'}</button>
        {error && <p role="alert">{error}</p>}
      </form>
      <Link to={registering ? '/login' : '/register'} state={{ returnPath: destination }}>
        {registering ? 'Sign in instead' : 'Create an account'}
      </Link>
    </main>
  )
}
