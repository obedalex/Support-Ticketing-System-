import { request } from '../../api/client'

export type TicketStatus = 'SENT' | 'UNDER_REVIEW' | 'ON_HOLD' | 'DONE' | 'CANCELLED' | 'REOPENED'
export type NewTicket = { title: string; description: string }
export type Ticket = NewTicket & {
  id: string
  status: TicketStatus
  createdById: string
  assignedToId: string | null
  createdAt: string
  updatedAt: string
}

export const statusLabels: Record<TicketStatus, string> = {
  SENT: 'Sent',
  UNDER_REVIEW: 'Under review',
  ON_HOLD: 'On hold',
  DONE: 'Done',
  CANCELLED: 'Cancelled',
  REOPENED: 'Reopened',
}

const transitions: Partial<Record<TicketStatus, readonly TicketStatus[]>> = {
  SENT: ['UNDER_REVIEW'],
  UNDER_REVIEW: ['ON_HOLD', 'DONE'],
  ON_HOLD: ['UNDER_REVIEW'],
}

export function allowedStatuses(status: TicketStatus) {
  return transitions[status] ?? []
}

const ticketPath = (id: string) => `/tickets/${encodeURIComponent(id)}`

export async function listTickets(token: string, signal: AbortSignal) {
  return (await request<{ tickets: Ticket[] }>('/tickets', { token, signal })).tickets
}

export async function readTicket(token: string, id: string, signal: AbortSignal) {
  return (await request<{ ticket: Ticket }>(ticketPath(id), { token, signal })).ticket
}

export async function createTicket(token: string, body: NewTicket) {
  return (await request<{ ticket: Ticket }>('/tickets', { token, method: 'POST', body })).ticket
}

export async function updateTicketStatus(token: string, id: string, status: TicketStatus) {
  return (await request<{ ticket: Ticket }>(`${ticketPath(id)}/status`, {
    token,
    method: 'PATCH',
    body: { status },
  })).ticket
}
