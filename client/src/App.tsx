import { Link, Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { AuthRoute } from './features/auth/AuthRoute'
import { useSession } from './features/auth/session'
import { CreateTicketRoute, TicketDetailRoute, TicketListRoute } from './features/tickets/TicketRoutes'

function ProtectedRoutes() {
  const { session, endSession } = useSession()
  const { pathname, search } = useLocation()
  if (!session) {
    return <Navigate to="/login" replace state={{ returnPath: pathname + search }} />
  }
  return (
    <>
      <header>
        <nav aria-label="Account">
          <Link to="/tickets">Tickets</Link>{' '}
          <span>{session.user.username}</span>{' '}
          <button onClick={() => endSession(session.id)}>Sign out</button>
        </nav>
      </header>
      <Outlet />
    </>
  )
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<AuthRoute key="login" mode="login" />} />
      <Route path="/register" element={<AuthRoute key="register" mode="register" />} />
      <Route element={<ProtectedRoutes />}>
        <Route path="/tickets" element={<TicketListRoute />} />
        <Route path="/tickets/new" element={<CreateTicketRoute />} />
        <Route path="/tickets/:id" element={<TicketDetailRoute />} />
      </Route>
      <Route path="*" element={<Navigate to="/tickets" replace />} />
    </Routes>
  )
}
