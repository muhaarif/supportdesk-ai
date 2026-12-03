import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DashboardStats } from '../api';
import { useAuth } from '../auth';
import { PRIORITY_LABEL, STATUS_LABEL, formatDate, secondaryButtonClass } from '../components/ticket-ui';

// Reference data-viz palette: categorical slots 1-2, recessive chrome, text inks.
const C = {
  series1: '#2a78d6', // blue: created / single-series bars
  series2: '#eb6834', // orange: resolved
  grid: '#e1e0d9',
  axis: '#c3c2b7',
  muted: '#898781',
  ink: '#0b0b0b',
  ink2: '#52514e',
};

const tick = { fill: C.muted, fontSize: 12 };
const tooltipStyle = {
  contentStyle: { borderRadius: 8, border: '1px solid rgba(11,11,11,0.10)', fontSize: 12, color: C.ink },
  labelStyle: { color: C.ink2, marginBottom: 4 },
};

const shortDay = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

function formatHours(h: number | null): string {
  if (h === null) return '—';
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 48) return `${h.toFixed(1)} h`;
  return `${(h / 24).toFixed(1)} days`;
}

function Tile({ label, value, hint, to }: { label: string; value: ReactNode; hint?: string; to?: string }) {
  const body = (
    <>
      <div className="text-sm text-slate-600">{label}</div>
      <div className="mt-1 text-3xl font-semibold text-slate-900">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </>
  );
  return to ? (
    <Link to={to} className="block rounded-lg border bg-white p-4 hover:border-blue-300">
      {body}
    </Link>
  ) : (
    <div className="rounded-lg border bg-white p-4">{body}</div>
  );
}

function Card({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-lg border bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One-series horizontal bar chart (single hue, no legend; the card title names it). */
function CountBars({ data, height }: { data: { label: string; count: number }[]; height: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} layout="vertical" margin={{ left: 8, right: 32, top: 0, bottom: 0 }} barCategoryGap={6}>
        <CartesianGrid horizontal={false} stroke={C.grid} />
        <XAxis type="number" allowDecimals={false} tick={tick} axisLine={{ stroke: C.axis }} tickLine={false} />
        <YAxis type="category" dataKey="label" width={150} tick={{ ...tick, fill: C.ink2 }} axisLine={false} tickLine={false} />
        <Tooltip {...tooltipStyle} cursor={{ fill: 'rgba(42,120,214,0.06)' }} formatter={(v) => [v, 'Tickets']} />
        <Bar
          dataKey="count"
          fill={C.series1}
          radius={[0, 4, 4, 0]}
          maxBarSize={22}
          label={{ position: 'right', fill: C.ink2, fontSize: 12 }}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

export function DashboardPage() {
  const { session, request } = useAuth();
  const queryClient = useQueryClient();
  const [showTable, setShowTable] = useState(false);
  const { data, error, isLoading, isFetching } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => request<DashboardStats>('/dashboard/stats'),
    refetchInterval: 60_000,
  });

  const refresh = async () => {
    const fresh = await request<DashboardStats>('/dashboard/stats?refresh=true');
    queryClient.setQueryData(['dashboard'], fresh);
  };

  if (isLoading) return <p className="text-slate-500">Loading dashboard…</p>;
  if (error || !data) return <p className="text-red-600">{(error as Error)?.message ?? 'Could not load stats'}</p>;

  const k = data.kpis;
  const mine = data.scope === 'mine';
  const perDay = data.perDay.map((d) => ({ ...d, label: shortDay(d.day) }));
  const created30 = data.perDay.reduce((s, d) => s + d.created, 0);
  const resolved30 = data.perDay.reduce((s, d) => s + d.resolved, 0);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">{mine ? 'My queue' : `${session?.tenant.name ?? 'Company'} dashboard`}</h2>
          <p className="text-sm text-slate-500">
            {mine ? 'Tickets assigned to you. ' : ''}Updated {formatDate(data.generatedAt)} · refreshes every minute
          </p>
        </div>
        <button className={secondaryButtonClass} disabled={isFetching} onClick={() => void refresh()}>
          Refresh now
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Tile
          label="Unresolved"
          value={k.open}
          hint="open, in progress or waiting"
          to="/tickets?status=open,in_progress,waiting_on_customer"
        />
        {!mine && (
          <Tile label="Unassigned" value={k.unassigned} hint="open, no agent" to="/tickets?assignee=unassigned&status=open,in_progress,waiting_on_customer" />
        )}
        <Tile label="Urgent" value={k.urgent} hint="open, urgent priority" to="/tickets?priority=urgent&status=open,in_progress,waiting_on_customer" />
        <Tile label="Overdue" value={k.overdue} hint="open, past due date" />
        <Tile label="Avg first response" value={formatHours(k.avgFirstResponseHours)} hint="tickets from last 30 days" />
        <Tile label="Avg time to resolve" value={formatHours(k.avgResolutionHours)} hint="resolved in last 30 days" />
      </div>

      <Card
        title="Tickets created vs resolved, last 30 days"
        action={
          <button className="text-sm text-blue-700 underline" onClick={() => setShowTable((s) => !s)}>
            {showTable ? 'Show chart' : 'Show table'}
          </button>
        }
      >
        <p className="mb-2 text-sm text-slate-600">
          {created30} created · {resolved30} resolved (days in UTC)
        </p>
        {showTable ? (
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-sm tabular-nums">
              <thead className="sticky top-0 bg-white text-left text-slate-600">
                <tr>
                  <th className="py-1">Day</th>
                  <th className="py-1 text-right">Created</th>
                  <th className="py-1 text-right">Resolved</th>
                </tr>
              </thead>
              <tbody>
                {[...perDay].reverse().map((d) => (
                  <tr key={d.day} className="border-t">
                    <td className="py-1">{d.label}</td>
                    <td className="py-1 text-right">{d.created}</td>
                    <td className="py-1 text-right">{d.resolved}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          // Daily counts are whole numbers: paired bars per day, not a smoothed line.
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={perDay} margin={{ left: 0, right: 16, top: 8, bottom: 0 }} barGap={2} barCategoryGap="20%">
              <CartesianGrid vertical={false} stroke={C.grid} />
              <XAxis dataKey="label" tick={tick} axisLine={{ stroke: C.axis }} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
              <YAxis allowDecimals={false} tick={tick} axisLine={false} tickLine={false} width={32} />
              <Tooltip {...tooltipStyle} cursor={{ fill: 'rgba(42,120,214,0.06)' }} />
              <Legend iconType="square" wrapperStyle={{ fontSize: 12, color: C.ink2 }} />
              <Bar dataKey="created" name="Created" fill={C.series1} radius={[4, 4, 0, 0]} maxBarSize={10} isAnimationActive={false} />
              <Bar dataKey="resolved" name="Resolved" fill={C.series2} radius={[4, 4, 0, 0]} maxBarSize={10} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="All tickets by status">
          <CountBars height={200} data={data.byStatus.map((s) => ({ label: STATUS_LABEL[s.status], count: s.count }))} />
        </Card>
        <Card title="Open tickets by priority">
          <CountBars height={200} data={data.openByPriority.map((p) => ({ label: PRIORITY_LABEL[p.priority], count: p.count }))} />
        </Card>
      </div>

      {data.agents && (
        <Card title="Team workload">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-slate-600">
                <tr>
                  <th className="py-1">Agent</th>
                  <th className="py-1">Role</th>
                  <th className="py-1 text-right">Open</th>
                  <th className="py-1 text-right">High / urgent</th>
                  <th className="py-1 text-right">Resolved (30 days)</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {data.agents.map((a) => (
                  <tr key={a.id} className="border-t">
                    <td className="py-1.5 font-medium">{a.name}</td>
                    <td className="py-1.5 capitalize text-slate-600">{a.role}</td>
                    <td className="py-1.5 text-right">{a.open}</td>
                    <td className="py-1.5 text-right">{a.highPriority}</td>
                    <td className="py-1.5 text-right">{a.resolvedLast30Days}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {data.ai && data.kb && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile
            label="AI tokens today"
            value={data.ai.tokensToday.toLocaleString()}
            hint={`of ${data.ai.dailyBudget.toLocaleString()} daily budget`}
          />
          <Tile label="AI summaries" value={data.ai.summariesLast30Days} hint="last 30 days" />
          <Tile label="AI reply drafts" value={data.ai.repliesLast30Days} hint="last 30 days" />
          <Tile label="Help articles" value={data.kb.published} hint={`published · ${data.kb.drafts} draft(s)`} to="/kb" />
        </div>
      )}
    </section>
  );
}
