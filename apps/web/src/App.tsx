import { useQuery } from '@tanstack/react-query';
import { Link, Route, Routes } from 'react-router-dom';
import { getHealth } from './api';
import { RequireAuth, useAuth } from './auth';
import { LoginPage, RegisterPage } from './pages/AuthPages';
import { DashboardPage } from './pages/DashboardPage';
import { KbArticlePage, KbEditPage, KbPage } from './pages/KbPages';
import { NewTicketPage } from './pages/NewTicketPage';
import { TicketDetailPage } from './pages/TicketDetailPage';
import { TicketsPage } from './pages/TicketsPage';

function SystemStatus() {
  const { data, isLoading, error } = useQuery({ queryKey: ['health'], queryFn: getHealth });
  if (isLoading) return <p className="text-slate-500">Checking services…</p>;
  if (error) return <p className="text-red-600">API unreachable: {(error as Error).message}</p>;
  return (
    <ul className="space-y-1 text-sm">
      <li>API: {data?.status}</li>
      <li>PostgreSQL: {data?.db}</li>
      <li>Redis: {data?.redis}</li>
    </ul>
  );
}

function Home() {
  const { session } = useAuth();
  return (
    <section className="space-y-4">
      {session && (
        <p>
          Welcome, <strong>{session.user.name}</strong> ({session.user.role}) at{' '}
          <strong>{session.tenant.name}</strong>.
        </p>
      )}
      <h2 className="text-lg font-semibold">System status</h2>
      <SystemStatus />
      <p className="text-sm text-slate-500">
        API docs: <a className="underline" href="/api/docs">/api/docs</a>
      </p>
    </section>
  );
}

function Nav() {
  const { session, logout } = useAuth();
  return (
    <nav className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
      <h1 className="font-bold">SupportDesk AI</h1>
      <Link to="/">Home</Link>
      {session && <Link to="/tickets">Tickets</Link>}
      {session && <Link to="/kb">Knowledge base</Link>}
      {session && session.user.role !== 'customer' && <Link to="/admin">Dashboard</Link>}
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
          <Route path="/" element={<Home />} />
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
