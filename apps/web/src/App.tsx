import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { RequireAuth, useAuth } from './auth';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { DashboardPage } from './pages/DashboardPage';
import { KbArticlePage, KbEditPage, KbPage } from './pages/KbPages';
import { NewTicketPage } from './pages/NewTicketPage';
import { TicketDetailPage } from './pages/TicketDetailPage';
import { TicketsPage } from './pages/TicketsPage';

/** `/` sends each person to their start page: staff to the dashboard, customers to their tickets. */
function StartPage() {
  const { session, loading } = useAuth();
  if (loading) return <p className="text-slate-500">Loading…</p>;
  if (!session) return <Navigate to="/login" replace />;
  return <Navigate to={session.user.role === 'customer' ? '/tickets' : '/admin'} replace />;
}

function Nav() {
  const { session, logout } = useAuth();
  return (
    <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
      <h1 className="font-bold">SupportDesk AI</h1>
      {session && session.user.role !== 'customer' && <Link to="/admin">Dashboard</Link>}
      {session && <Link to="/tickets">Tickets</Link>}
      {session && <Link to="/kb">Knowledge base</Link>}
      <span className="ml-auto flex items-center gap-4 text-sm">
        {session ? (
          <>
            <span className="text-slate-600">
              {session.user.email} · {session.tenant.slug}
            </span>
            <button className="underline" onClick={() => void logout()}>
              Log out
            </button>
          </>
        ) : (
          <>
            <Link to="/login">Log in</Link>
            <Link to="/register">Register</Link>
          </>
        )}
      </span>
    </nav>
  );
}

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b bg-white">
        <Nav />
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Routes>
          <Route path="/" element={<StartPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/tickets" element={<RequireAuth><TicketsPage /></RequireAuth>} />
          <Route path="/tickets/new" element={<RequireAuth><NewTicketPage /></RequireAuth>} />
          <Route path="/tickets/:id" element={<RequireAuth><TicketDetailPage /></RequireAuth>} />
          <Route path="/kb" element={<RequireAuth><KbPage /></RequireAuth>} />
          <Route path="/kb/new" element={<RequireAuth roles={['admin', 'agent']}><KbEditPage /></RequireAuth>} />
          <Route path="/kb/:id" element={<RequireAuth><KbArticlePage /></RequireAuth>} />
          <Route path="/kb/:id/edit" element={<RequireAuth roles={['admin', 'agent']}><KbEditPage /></RequireAuth>} />
          <Route
            path="/admin"
            element={<RequireAuth roles={['admin', 'agent']}><DashboardPage /></RequireAuth>}
          />
        </Routes>
      </main>
    </div>
  );
}
