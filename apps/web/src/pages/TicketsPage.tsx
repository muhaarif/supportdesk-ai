import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { TICKET_PRIORITIES, TICKET_STATUSES, type TicketPage } from '../api';
import { useAuth } from '../auth';
import {
  PRIORITY_LABEL,
  PriorityBadge,
  STATUS_LABEL,
  StatusBadge,
  buttonClass,
  formatDate,
  inputClass,
  secondaryButtonClass,
} from '../components/ticket-ui';

const PAGE_SIZE = 20;

export function TicketsPage() {
  const { session, request } = useAuth();
  const isStaff = session?.user.role !== 'customer';
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');

  // Filters live in the URL so a filtered view can be bookmarked or shared.
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  };

  const query = new URLSearchParams(params);
  query.set('pageSize', String(PAGE_SIZE));
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['tickets', query.toString()],
    queryFn: () => request<TicketPage>(`/tickets?${query}`),
    placeholderData: keepPreviousData,
  });

  const page = data?.page ?? 1;
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    setParam('q', search.trim());
  };

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold">{isStaff ? 'Tickets' : 'My tickets'}</h2>
        <Link to="/tickets/new" className={buttonClass}>
          New ticket
        </Link>
      </div>

      <div className="flex flex-wrap items-end gap-2 rounded border bg-white p-3">
        <form onSubmit={onSearch} className="flex gap-2">
          <input
            aria-label="Search tickets"
            placeholder="Search title, text or TCK-12"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={`${inputClass} w-56`}
          />
          <button className={secondaryButtonClass}>Search</button>
        </form>
        <select
          aria-label="Status"
          className={inputClass}
          value={params.get('status') ?? ''}
          onChange={(e) => setParam('status', e.target.value)}
        >
          <option value="">Any status</option>
          <option value="open,in_progress,waiting_on_customer">All unresolved</option>
          {TICKET_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <select
          aria-label="Priority"
          className={inputClass}
          value={params.get('priority') ?? ''}
          onChange={(e) => setParam('priority', e.target.value)}
        >
          <option value="">Any priority</option>
          {TICKET_PRIORITIES.map((p) => (
            <option key={p} value={p}>
              {PRIORITY_LABEL[p]}
            </option>
          ))}
        </select>
        {isStaff && (
          <select
            aria-label="Assignee"
            className={inputClass}
            value={params.get('assignee') ?? ''}
            onChange={(e) => setParam('assignee', e.target.value)}
          >
            <option value="">Anyone</option>
            <option value="me">Assigned to me</option>
            <option value="unassigned">Unassigned</option>
          </select>
        )}
        <select
          aria-label="Sort"
          className={inputClass}
          value={params.get('sort') ?? 'newest'}
          onChange={(e) => setParam('sort', e.target.value === 'newest' ? '' : e.target.value)}
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="updated">Recently updated</option>
          <option value="priority">Highest priority</option>
        </select>
        {params.toString() && (
          <button
            className="text-sm text-slate-600 underline"
            onClick={() => {
              setSearch('');
              setParams(new URLSearchParams());
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      {error && <p className="text-red-600">{(error as Error).message}</p>}
      {isLoading && <p className="text-slate-500">Loading tickets…</p>}

      {data && (
        <div className={`overflow-x-auto rounded border bg-white ${isFetching ? 'opacity-70' : ''}`}>
          <table className="w-full text-left text-sm">
            <thead className="border-b bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2">Ticket</th>
                <th className="px-3 py-2">Title</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Priority</th>
                <th className="px-3 py-2">Assignee</th>
                {isStaff && <th className="px-3 py-2">Requester</th>}
                <th className="px-3 py-2">Updated</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((t) => (
                <tr key={t.id} className="border-b last:border-0 hover:bg-slate-50">
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs text-slate-500">{t.key}</td>
                  <td className="px-3 py-2">
                    <Link to={`/tickets/${t.id}`} className="font-medium text-blue-700 hover:underline">
                      {t.title}
                    </Link>
                  </td>
                  <td className="px-3 py-2"><StatusBadge status={t.status} /></td>
                  <td className="px-3 py-2"><PriorityBadge priority={t.priority} /></td>
                  <td className="px-3 py-2">{t.assignee?.name ?? <span className="text-slate-400">Unassigned</span>}</td>
                  {isStaff && <td className="px-3 py-2">{t.createdBy.name}</td>}
                  <td className="whitespace-nowrap px-3 py-2 text-slate-500">{formatDate(t.updatedAt)}</td>
                </tr>
              ))}
              {data.items.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-slate-500">
                    No tickets match these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {data && data.total > 0 && (
        <div className="flex items-center justify-between text-sm text-slate-600">
          <span>
            {(page - 1) * data.pageSize + 1}–{Math.min(page * data.pageSize, data.total)} of {data.total}
          </span>
          <span className="flex gap-2">
            <button
              className={secondaryButtonClass}
              disabled={page <= 1}
              onClick={() => setParam('page', String(page - 1))}
            >
              Previous
            </button>
            <button
              className={secondaryButtonClass}
              disabled={page >= lastPage}
              onClick={() => setParam('page', String(page + 1))}
            >
              Next
            </button>
          </span>
        </div>
      )}
    </section>
  );
}
