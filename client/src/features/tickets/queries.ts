import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../api/client'
import { useSession } from '../auth/session'
import { createTicket, listTickets, readTicket, updateTicketStatus } from './api'
import type { NewTicket, Ticket, TicketStatus } from './api'

const listKey = (sessionId: number) => ['tickets', sessionId, 'list'] as const
const detailKey = (sessionId: number, id: string) => ['tickets', sessionId, 'detail', id] as const

function useTicketSession() {
  const { session, isCurrent, endSession } = useSession()
  if (!session) throw new Error('Ticket routes require a session.')
  const { id: sessionId, token, expiresAt } = session

  async function authenticated<T>(operation: (token: string) => Promise<T>) {
    if (!isCurrent(sessionId) || expiresAt <= Date.now()) {
      endSession(sessionId)
      throw new ApiError(401, 'Sign in again to continue.')
    }
    try {
      return await operation(token)
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) endSession(sessionId)
      throw error
    }
  }

  return { sessionId, authenticated, isCurrent }
}

export function useTickets() {
  const { sessionId, authenticated } = useTicketSession()
  return useQuery({
    queryKey: listKey(sessionId),
    queryFn: ({ signal }) => authenticated((token) => listTickets(token, signal)),
  })
}

export function useTicket(id: string) {
  const { sessionId, authenticated } = useTicketSession()
  return useQuery({
    queryKey: detailKey(sessionId, id),
    queryFn: ({ signal }) => authenticated((token) => readTicket(token, id, signal)),
  })
}

function useTicketMutations() {
  const { sessionId, authenticated, isCurrent } = useTicketSession()
  const queryClient = useQueryClient()

  async function saveTicket(ticket: Ticket) {
    if (!isCurrent(sessionId)) return
    const key = detailKey(sessionId, ticket.id)
    await queryClient.cancelQueries({ queryKey: key })
    if (!isCurrent(sessionId)) return
    queryClient.setQueryData(key, ticket)
    void queryClient.invalidateQueries({ queryKey: listKey(sessionId) })
  }

  return { sessionId, authenticated, isCurrent, queryClient, saveTicket }
}

export function useCreateTicket() {
  const { authenticated, saveTicket } = useTicketMutations()
  return useMutation({
    mutationFn: (body: NewTicket) => authenticated((token) => createTicket(token, body)),
    onSuccess: saveTicket,
  })
}

export function useUpdateTicketStatus(id: string) {
  const { sessionId, authenticated, isCurrent, queryClient, saveTicket } = useTicketMutations()
  return useMutation({
    mutationFn: (status: TicketStatus) => authenticated((token) => updateTicketStatus(token, id, status)),
    onSuccess: saveTicket,
    async onError(error) {
      if (error instanceof ApiError && error.status === 409 && isCurrent(sessionId)) {
        void queryClient.invalidateQueries({ queryKey: listKey(sessionId) })
        await queryClient.invalidateQueries({ queryKey: detailKey(sessionId, id) })
      }
    },
  })
}
