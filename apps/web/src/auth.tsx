import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api, ApiError, type Role, type Session } from './api';

export type RequestFn = <T>(path: string, options?: { method?: string; body?: unknown }) => Promise<T>;

interface AuthState {
  session: Session | null;
  /** Authenticated API call; on a 401 it refreshes the access token once and retries. */
  request: RequestFn;
  /** True until the first silent refresh attempt finishes. */
  loading: boolean;
  login: (input: { tenantSlug: string; email: string; password: string }) => Promise<void>;
  register: (input: {
    companyName: string;
    slug: string;
    adminName: string;
    email: string;
    password: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

// Access token lives only in memory; the refresh token is an httpOnly cookie the page cannot read.
const REFRESH_BEFORE_EXPIRY_MS = 60_000;

function tokenExpiry(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

// Refresh tokens are single-use (reuse revokes the session), so concurrent refreshes
// (e.g. React StrictMode running effects twice) must share one request.
let inflight: Promise<Session> | null = null;
function refreshOnce(): Promise<Session> {
  inflight ??= api<Session>('/auth/refresh', { method: 'POST' }).finally(() => {
    inflight = null;
  });
  return inflight;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const sessionRef = useRef<Session | null>(null);
  sessionRef.current = session;

  const request = useCallback<RequestFn>(async <T,>(path: string, options: { method?: string; body?: unknown } = {}) => {
    try {
      return await api<T>(path, { ...options, token: sessionRef.current?.accessToken });
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 401) throw err;
      const renewed = await refreshOnce().catch(() => null);
      setSession(renewed);
      if (!renewed) throw err;
      return api<T>(path, { ...options, token: renewed.accessToken });
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      setSession(await refreshOnce());
    } catch {
      setSession(null);
    }
  }, []);

  // Restore the session on page load.
  useEffect(() => {
    void refresh().finally(() => setLoading(false));
  }, [refresh]);

  // Renew the access token shortly before it expires.
  useEffect(() => {
    if (!session) return;
    const untilRefresh = tokenExpiry(session.accessToken) - Date.now() - REFRESH_BEFORE_EXPIRY_MS;
    // Clamp: at least 5 s, at most 10 min (setTimeout overflows past ~24.8 days).
    const wait = Math.min(Math.max(untilRefresh, 5_000), 10 * 60_000);
    const timer = setTimeout(() => void refresh(), wait);
    return () => clearTimeout(timer);
  }, [session, refresh]);

  const value = useMemo<AuthState>(
    () => ({
      session,
      request,
      loading,
      login: async (input) => setSession(await api<Session>('/auth/login', { method: 'POST', body: input })),
      register: async (input) =>
        setSession(await api<Session>('/auth/register-tenant', { method: 'POST', body: input })),
      logout: async () => {
        await api('/auth/logout', { method: 'POST' }).catch(() => undefined);
        setSession(null);
      },
    }),
    [session, loading, request],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Renders children only for signed-in users with one of `roles` (any role if omitted). */
export function RequireAuth({ children, roles }: { children: ReactNode; roles?: Role[] }) {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="text-slate-500">Loading…</p>;
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (roles && !roles.includes(session.user.role)) {
    return <p className="text-red-600">Your role ({session.user.role}) cannot open this page.</p>;
  }
  return <>{children}</>;
}
