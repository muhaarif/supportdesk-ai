import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import App from './App';
import { AuthProvider } from './auth';

// Recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup(); // unmount the previous test's app, so its links don't leak into the next test
  vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const STATS = {
  generatedAt: '2026-12-02T10:00:00Z',
  cached: false,
  scope: 'mine',
  kpis: {
    open: 7,
    unassigned: 0,
    overdue: 1,
    urgent: 2,
    createdLast30Days: 9,
    total: 12,
    avgFirstResponseHours: 1.5,
    avgResolutionHours: 30,
  },
  byStatus: [{ status: 'open', count: 7 }],
  openByPriority: [{ priority: 'urgent', count: 2 }],
  perDay: [{ day: '2026-12-01', created: 3, resolved: 1 }],
};

function mockApi(role: 'agent' | 'customer' | null) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.endsWith('/auth/refresh')) {
      return role
        ? json({
            accessToken: 'x.eyJleHAiOjk5OTk5OTk5OTl9.y',
            user: { id: '1', email: 'ada@acme.test', name: 'Ada', role, isActive: true },
            tenant: { id: 't', name: 'Acme', slug: 'acme' },
          })
        : json({ message: 'Missing or malformed refresh token' }, 401);
    }
    if (url.endsWith('/health')) return json({ status: 'ok', db: 'ok', redis: 'ok' });
    if (url.includes('/dashboard/stats')) return json(STATS);
    return json({}, 404);
  });
}

function renderAt(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('App', () => {
  it('sends a signed-out visitor from the start page to the login form', async () => {
    mockApi(null);
    renderAt('/');
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Register' })).toBeTruthy();
  });

  it('redirects a signed-out visitor from a protected page to the login form', async () => {
    mockApi(null);
    renderAt('/tickets');
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy();
  });

  it('restores the session from the refresh cookie and starts a customer on their tickets', async () => {
    mockApi('customer');
    renderAt('/');
    expect(await screen.findByRole('heading', { name: 'My tickets' })).toBeTruthy();
    expect(screen.getByText('ada@acme.test · acme')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Dashboard' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull();
  });

  it('starts staff on the dashboard, first in the menu', async () => {
    mockApi('agent');
    renderAt('/');
    expect(await screen.findByText('My queue')).toBeTruthy();
    const menu = screen.getAllByRole('link').map((l) => l.textContent);
    expect(menu.slice(0, 3)).toEqual(['Dashboard', 'Tickets', 'Knowledge base']);
    expect(menu).not.toContain('Home');
  });

  it('blocks a customer from the dashboard page', async () => {
    mockApi('customer');
    renderAt('/admin');
    expect(await screen.findByText(/cannot open this page/)).toBeTruthy();
  });

  it("shows an agent their own queue's stats", async () => {
    mockApi('agent');
    renderAt('/admin');
    expect(await screen.findByText('My queue')).toBeTruthy();
    expect(screen.getByText('Unresolved').nextSibling?.textContent).toBe('7');
    expect(screen.getByText('1.5 h')).toBeTruthy();
    expect(screen.getByText('30.0 h')).toBeTruthy();
    expect(screen.queryByText('Team workload')).toBeNull();
  });
});
