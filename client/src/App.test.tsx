// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { SessionProvider } from './features/auth/SessionProvider'
import type { Profile } from './features/auth/api'
import type { Ticket } from './features/tickets/api'

const worker: Profile = { id: 'worker', username: 'Worker', email: 'worker@example.test', role: 'WORKER' }
const developer: Profile = { id: 'dev', username: 'Developer', email: 'dev@example.test', role: 'DEVELOPER' }
const ticket: Ticket = {
  id: 'ticket-1',
  title: 'Network support',
  description: 'The network is down',
  status: 'SENT',
  createdById: worker.id,
  assignedToId: developer.id,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}

const clients: QueryClient[] = []
const json = (data: object, status = 200) => new Response(JSON.stringify(data), { status })
const accessToken = (user: Profile, expiresAt = Date.now() + 900_000) =>
  `header.${btoa(JSON.stringify({ userId: user.id, exp: expiresAt / 1000 })).replace(/=+$/, '')}.signature`

type Handler = (request: {
  path: string
  method: string
  body: unknown
  token: string | null
  signal: AbortSignal | null | undefined
}) => Response | Promise<Response>

function mockApi(
  handler: Handler,
  accounts = [worker],
  tokenFor = accessToken,
) {
  const tokens = new Map(accounts.map((user) => [tokenFor(user), user]))
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    const path = new URL(url, 'http://localhost').pathname
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : undefined
    const token = new Headers(options.headers).get('Authorization')
    if (path === '/auth/login') {
      const account = accounts.find((user) => user.email === body.email && body.password === 'password')
      if (!account) return json({ message: 'Invalid email or password' }, 401)
      const [accessToken] = [...tokens].find(([, user]) => user.id === account.id)!
      return json({ accessToken, user: { id: account.id, username: account.username, email: account.email } })
    }
    if (path === '/auth/me') {
      const user = tokens.get(token?.slice('Bearer '.length) ?? '')
      return user ? json({ user }) : json({ message: 'Authentication required' }, 401)
    }
    return handler({ path, method: options.method ?? 'GET', body, token, signal: options.signal })
  }))
  return [...tokens.keys()]
}

function start(path = '/tickets') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 15_000 }, mutations: { retry: false } },
  })
  clients.push(client)
  render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <MemoryRouter initialEntries={[path]}><App /></MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  )
  return client
}

function signIn(user = worker, password = 'password') {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: user.email } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('ticket application', () => {
  it('returns to a protected ticket after login and waits for the profile first', async () => {
    const order: string[] = []
    const [token] = mockApi(({ path, token: authorization }) => {
      expect(path).toBe('/tickets/ticket-1')
      expect(authorization).toBe(`Bearer ${token}`)
      return json({ ticket })
    })
    const fetch = vi.mocked(globalThis.fetch)
    const respond = fetch.getMockImplementation()!
    fetch.mockImplementation(async (...args) => {
      order.push(new URL(String(args[0]), 'http://localhost').pathname)
      return respond(...args)
    })
    start('/tickets/ticket-1')
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy()
    signIn(worker, 'wrong')
    expect((await screen.findByRole('alert')).textContent).toBe('Invalid email or password')
    expect(order).toEqual(['/auth/login'])

    signIn()
    expect(await screen.findByRole('heading', { name: ticket.title })).toBeTruthy()
    expect(order).toEqual(['/auth/login', '/auth/login', '/auth/me', '/tickets/ticket-1'])
    expect(screen.queryByRole('button', { name: 'Under review' })).toBeNull()
  })

  it('registers an account and returns to sign-in', async () => {
    const register = vi.fn(({ path, body }) => {
      expect(path).toBe('/auth/register')
      expect(body).toEqual({ username: worker.username, email: worker.email, password: 'password' })
      return json({ user: worker }, 201)
    })
    mockApi(register)
    start('/register')
    for (const [label, value] of [['Username', worker.username], ['Email', worker.email], ['Password', 'password']]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    }
    fireEvent.click(screen.getByRole('button', { name: 'Register' }))
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(register).toHaveBeenCalledOnce()
  })

  it('lets workers create tickets and navigates to the server response', async () => {
    const create = vi.fn()
    mockApi(({ path, method, body }) => {
      expect(path).toBe('/tickets')
      if (method === 'GET') return json({ tickets: [] })
      create(body)
      return json({ ticket: { ...ticket, assignedToId: null } }, 201)
    })
    const client = start('/tickets/new')
    signIn()
    expect(await screen.findByRole('heading', { name: 'Create a ticket' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '   ' } })
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: ticket.description } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit ticket' }))
    expect(screen.getByRole('alert').textContent).toBe('Enter a title and description.')
    expect(create).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: ` ${ticket.title} ` } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit ticket' }))
    expect(await screen.findByRole('heading', { name: ticket.title })).toBeTruthy()
    expect(create).toHaveBeenCalledExactlyOnceWith({ title: ticket.title, description: ticket.description })
    expect(client.getQueriesData({ queryKey: ['tickets'] })).toHaveLength(1)
  })

  it('refreshes a conflicting status and lets the assigned developer submit the new action', async () => {
    let latest = ticket
    const updates: unknown[] = []
    mockApi(({ path, method, body }) => {
      if (path === '/tickets/ticket-1' && method === 'GET') return json({ ticket: latest })
      expect(path).toBe('/tickets/ticket-1/status')
      expect(method).toBe('PATCH')
      updates.push(body)
      if (updates.length === 1) {
        latest = { ...latest, status: 'UNDER_REVIEW' }
        return json({ message: 'Status change conflicts with the current ticket state' }, 409)
      }
      latest = { ...latest, status: 'DONE' }
      return json({ ticket: latest })
    }, [developer])
    start('/tickets/ticket-1')
    signIn(developer)
    fireEvent.click(await screen.findByRole('button', { name: 'Under review' }))
    expect((await screen.findByRole('alert')).textContent).toContain('conflicts')
    expect(screen.getByText('Status Under review')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'On hold' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(await screen.findByText('Status Done')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(updates).toEqual([{ status: 'UNDER_REVIEW' }, { status: 'DONE' }])
  })

  it('cancels old queries and ignores a late unauthorized response after another user signs in', async () => {
    let oldResponse: ((response: Response) => void) | undefined
    let oldSignal: AbortSignal | null | undefined
    const [, second] = mockApi(({ path, token, signal }) => {
      if (path === '/tickets') return json({ tickets: [{ ...ticket, title: 'First session ticket' }] })
      if (token === `Bearer ${second}`) return json({ ticket: { ...ticket, title: 'Second session ticket' } })
      oldSignal = signal
      return new Promise<Response>((resolve) => { oldResponse = resolve })
    }, [worker, developer])
    const client = start()
    signIn()
    fireEvent.click(await screen.findByRole('link', { name: 'First session ticket' }))
    await waitFor(() => expect(oldResponse).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(oldSignal?.aborted).toBe(true)
    expect(client.getQueriesData({ queryKey: ['tickets'] })).toEqual([])
    signIn(developer)
    expect(await screen.findByRole('heading', { name: 'Second session ticket' })).toBeTruthy()
    await act(async () => oldResponse!(json({ message: 'Expired bearer token' }, 401)))
    expect(screen.getByRole('heading', { name: 'Second session ticket' })).toBeTruthy()
  })

  it('signs out when the active session receives a protected 401', async () => {
    const read = vi.fn(() => json({ message: 'Expired bearer token' }, 401))
    mockApi(read)
    start()
    signIn()
    await waitFor(() => {
      expect(read).toHaveBeenCalledOnce()
      expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
    })
  })

  it('ends the local session at the token expiration time', async () => {
    vi.useFakeTimers()
    const expiresAt = Date.now() + 1000
    mockApi(() => json({ tickets: [] }), [worker], (user) => accessToken(user, expiresAt))
    const client = start()
    await act(async () => signIn())
    expect(screen.getByRole('heading', { name: 'My tickets' })).toBeTruthy()
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeTruthy()
    expect(client.getQueriesData({ queryKey: ['tickets'] })).toEqual([])
  })
})
