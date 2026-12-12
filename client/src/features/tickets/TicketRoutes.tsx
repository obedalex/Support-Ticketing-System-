import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ApiError, errorMessage } from '../../api/client'
import { useSession } from '../auth/session'
import { allowedStatuses, statusLabels } from './api'
import { useCreateTicket, useTicket, useTickets, useUpdateTicketStatus } from './queries'

function RetryMessage({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div>
      <p role="alert">{errorMessage(error)}</p>
      <button onClick={retry}>Retry</button>
    </div>
  )
}

export function TicketListRoute() {
  const { session } = useSession()
  const tickets = useTickets()
  return (
    <main>
      <h1>My tickets</h1>
      {session?.user.role === 'WORKER' && <Link to="/tickets/new">Create a ticket</Link>}
      {tickets.isPending && <p role="status">Loading tickets…</p>}
      {tickets.isError && <RetryMessage error={tickets.error} retry={() => void tickets.refetch()} />}
      {tickets.data?.length === 0 && !tickets.isError && <p>No tickets yet.</p>}
      {tickets.data && tickets.data.length > 0 && (
        <ul>
          {tickets.data.map((ticket) => (
            <li key={ticket.id}>
              <Link to={`/tickets/${encodeURIComponent(ticket.id)}`}>{ticket.title}</Link> ({statusLabels[ticket.status]})
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}

export function CreateTicketRoute() {
  const { session } = useSession()
  if (session?.user.role !== 'WORKER') {
    return <main><p role="alert">Only workers can create tickets.</p><Link to="/tickets">Back to tickets</Link></main>
  }
  return <CreateTicketForm />
}

function CreateTicketForm() {
  const mutation = useCreateTicket()
  const navigate = useNavigate()
  const [validation, setValidation] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (mutation.isPending) return
    const form = new FormData(event.currentTarget)
    const title = String(form.get('title') ?? '').trim()
    const description = String(form.get('description') ?? '').trim()
    if (!title || !description) {
      setValidation('Enter a title and description.')
      return
    }
    setValidation('')
    mutation.mutate({ title, description }, {
      onSuccess: (ticket) => navigate(`/tickets/${encodeURIComponent(ticket.id)}`, { replace: true }),
    })
  }

  return (
    <main>
      <h1>Create a ticket</h1>
      <form onSubmit={submit}>
        <p><label>Title <input name="title" required /></label></p>
        <p><label>Description <textarea name="description" required /></label></p>
        <button disabled={mutation.isPending}>{mutation.isPending ? 'Creating…' : 'Submit ticket'}</button>
        {validation && <p role="alert">{validation}</p>}
        {mutation.isError && !validation && <p role="alert">{errorMessage(mutation.error)}</p>}
      </form>
      <Link to="/tickets">Back to tickets</Link>
    </main>
  )
}

export function TicketDetailRoute() {
  const { id } = useParams()
  if (!id) return <p role="alert">Ticket unavailable.</p>
  return <TicketDetail key={id} id={id} />
}

function TicketDetail({ id }: { id: string }) {
  const { session } = useSession()
  const ticket = useTicket(id)
  const mutation = useUpdateTicketStatus(id)

  if (ticket.error instanceof ApiError && ticket.error.status === 404) {
    return <main><p role="alert">Ticket unavailable.</p><Link to="/tickets">Back to tickets</Link></main>
  }
  const data = ticket.data
  const developerCanUpdate = session?.user.role === 'DEVELOPER' && data?.assignedToId === session.user.id

  return (
    <main>
      <Link to="/tickets">Back to tickets</Link>
      {ticket.isPending && <p role="status">Loading ticket…</p>}
      {ticket.isError && <RetryMessage error={ticket.error} retry={() => void ticket.refetch()} />}
      {data && (
        <>
          <h1>{data.title}</h1>
          <p>{data.description}</p>
          <p>Status {statusLabels[data.status]}</p>
          {developerCanUpdate && allowedStatuses(data.status).map((status) => (
            <button key={status} disabled={mutation.isPending} onClick={() => {
              if (!mutation.isPending) mutation.mutate(status)
            }}>{statusLabels[status]}</button>
          ))}
          {mutation.isPending && <p role="status">Updating status…</p>}
          {mutation.isError && <p role="alert">{errorMessage(mutation.error)}</p>}
        </>
      )}
    </main>
  )
}
