import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  STATUS_TRANSITIONS,
  TICKET_PRIORITIES,
  type AssignableUser,
  type TicketComment,
  type TicketDetail,
  type TicketEvent,
  type TicketPriority,
  type TicketStatus,
} from '../api';
import { useAuth } from '../auth';
import { AiPanel } from '../components/AiPanel';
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

function describeEvent(e: TicketEvent): string {
  switch (e.type) {
    case 'created':
      return 'created the ticket';
    case 'status':
      return `changed status from ${STATUS_LABEL[e.oldValue as TicketStatus] ?? e.oldValue} to ${STATUS_LABEL[e.newValue as TicketStatus] ?? e.newValue}`;
    case 'priority':
      return `changed priority from ${e.oldValue} to ${e.newValue}`;
    case 'assigned':
      return e.newValue ? `assigned it to ${e.newValue}` : `unassigned ${e.oldValue ?? 'it'}`;
    case 'updated':
      return `edited ${e.newValue ?? 'the ticket'}`;
    default:
      return e.type;
  }
}

function Comment({ c }: { c: TicketComment }) {
  return (
    <li
      className={`rounded border p-3 ${c.isInternal ? 'border-amber-300 bg-amber-50' : 'bg-white'}`}
    >
      <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
        <span className="font-medium text-slate-800">{c.author.name}</span>
        <span>{c.author.role === 'customer' ? 'Customer' : 'Support'}</span>
        {c.isInternal && <span className="rounded bg-amber-200 px-1.5 text-amber-900">Internal note</span>}
        <span className="ml-auto">{formatDate(c.createdAt)}</span>
      </div>
      <p className="whitespace-pre-wrap text-sm">{c.body}</p>
    </li>
  );
}

export function TicketDetailPage() {
  const { id = '' } = useParams();
  const { session, request } = useAuth();
  const role = session?.user.role;
  const isStaff = role === 'admin' || role === 'agent';
  const queryClient = useQueryClient();
  const [reply, setReply] = useState('');
  const [internal, setInternal] = useState(false);

  const { data: t, isLoading, error } = useQuery({
    queryKey: ['ticket', id],
    queryFn: () => request<TicketDetail>(`/tickets/${id}`),
  });

  const { data: staff } = useQuery({
    queryKey: ['assignable'],
    queryFn: () => request<AssignableUser[]>('/users/assignable'),
    enabled: role === 'admin',
  });

  const onTicket = (ticket: TicketDetail) => {
    queryClient.setQueryData(['ticket', id], ticket);
    void queryClient.invalidateQueries({ queryKey: ['tickets'] });
    void queryClient.invalidateQueries({ queryKey: ['ticket-ai', id] });
  };

  const patch = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      request<TicketDetail>(`/tickets/${id}${path}`, { method: 'PATCH', body }),
    onSuccess: onTicket,
  });

  const comment = useMutation({
    mutationFn: (body: { body: string; isInternal: boolean }) =>
      request<TicketComment>(`/tickets/${id}/comments`, { method: 'POST', body }),
    onSuccess: () => {
      setReply('');
      setInternal(false);
      void queryClient.invalidateQueries({ queryKey: ['ticket', id] });
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      void queryClient.invalidateQueries({ queryKey: ['ticket-ai', id] });
    },
  });

  if (isLoading) return <p className="text-slate-500">Loading ticket…</p>;
  if (error || !t) return <p className="text-red-600">{(error as Error)?.message ?? 'Ticket not found'}</p>;

  const onReply = (e: FormEvent) => {
    e.preventDefault();
    if (reply.trim()) comment.mutate({ body: reply, isInternal: isStaff && internal });
  };

  const actionError = patch.error ?? comment.error;

  return (
    <section className="space-y-4">
      <Link to="/tickets" className="text-sm text-blue-700 hover:underline">
        ← Back to tickets
      </Link>

      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-slate-500">{t.key}</span>
          <StatusBadge status={t.status} />
          <PriorityBadge priority={t.priority} />
          {t.category && <span className="text-xs text-slate-500">#{t.category}</span>}
        </div>
        <h2 className="text-2xl font-semibold">{t.title}</h2>
        <p className="text-sm text-slate-500">
          Opened by {t.createdBy.name} on {formatDate(t.createdAt)}
        </p>
      </header>

      {actionError && <p className="rounded bg-red-50 p-2 text-sm text-red-700">{actionError.message}</p>}

      <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
        <div className="space-y-4">
          <div className="rounded border bg-white p-4">
            <p className="whitespace-pre-wrap text-sm">{t.description}</p>
          </div>

          <h3 className="font-semibold">Conversation</h3>
          {t.comments.length === 0 && <p className="text-sm text-slate-500">No replies yet.</p>}
          <ul className="space-y-2">
            {t.comments.map((c) => (
              <Comment key={c.id} c={c} />
            ))}
          </ul>

          {t.status !== 'closed' && (
            <form onSubmit={onReply} className="space-y-2">
              <textarea
                aria-label="Reply"
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                rows={4}
                placeholder={internal ? 'Internal note (customers will not see this)' : 'Write a reply…'}
                className={`${inputClass} w-full ${internal ? 'bg-amber-50' : ''}`}
              />
              <div className="flex items-center gap-4">
                <button disabled={comment.isPending || !reply.trim()} className={buttonClass}>
                  {comment.isPending ? 'Sending…' : internal ? 'Add note' : 'Send reply'}
                </button>
                {isStaff && (
                  <label className="flex items-center gap-1 text-sm">
                    <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
                    Internal note
                  </label>
                )}
              </div>
            </form>
          )}
        </div>

        <aside className="space-y-4">
          <div className="space-y-3 rounded border bg-white p-4 text-sm">
            {isStaff ? (
              <>
                <label className="block space-y-1">
                  <span className="font-medium">Status</span>
                  <select
                    className={`${inputClass} w-full`}
                    value={t.status}
                    disabled={patch.isPending}
                    onChange={(e) => patch.mutate({ path: '/status', body: { status: e.target.value } })}
                  >
                    {[t.status, ...STATUS_TRANSITIONS[t.status]].map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-medium">Priority</span>
                  <select
                    className={`${inputClass} w-full`}
                    value={t.priority}
                    disabled={patch.isPending}
                    onChange={(e) =>
                      patch.mutate({ path: '', body: { priority: e.target.value as TicketPriority } })
                    }
                  >
                    {TICKET_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_LABEL[p]}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="space-y-1">
                  <span className="block font-medium">Assignee</span>
                  {role === 'admin' ? (
                    <select
                      aria-label="Assignee"
                      className={`${inputClass} w-full`}
                      value={t.assignee?.id ?? ''}
                      disabled={patch.isPending}
                      onChange={(e) => patch.mutate({ path: '/assign', body: { assigneeId: e.target.value || null } })}
                    >
                      <option value="">Unassigned</option>
                      {staff?.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name} ({u.role})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span>{t.assignee?.name ?? 'Unassigned'}</span>
                      {t.assignee?.id === session?.user.id ? (
                        <button
                          className={secondaryButtonClass}
                          onClick={() => patch.mutate({ path: '/assign', body: { assigneeId: null } })}
                        >
                          Unassign me
                        </button>
                      ) : (
                        <button
                          className={secondaryButtonClass}
                          onClick={() => patch.mutate({ path: '/assign', body: { assigneeId: session?.user.id } })}
                        >
                          Assign to me
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
                <p>
                  <span className="font-medium">Assigned to:</span> {t.assignee?.name ?? 'Not yet assigned'}
                </p>
                {t.status !== 'closed' && (
                  <button
                    className={secondaryButtonClass}
                    disabled={patch.isPending}
                    onClick={() => patch.mutate({ path: '/status', body: { status: 'closed' } })}
                  >
                    Close ticket
                  </button>
                )}
              </>
            )}
          </div>

          {isStaff && (
            <AiPanel
              ticketId={t.id}
              onUseReply={(text) => {
                setReply(text);
                setInternal(false);
              }}
            />
          )}

          {isStaff && t.events.length > 0 && (
            <div className="rounded border bg-white p-4">
              <h3 className="mb-2 text-sm font-semibold">History</h3>
              <ol className="space-y-2 text-xs text-slate-600">
                {t.events.map((e) => (
                  <li key={e.id}>
                    <span className="font-medium text-slate-800">{e.actor?.name ?? 'System'}</span> {describeEvent(e)}
                    <span className="block text-slate-400">{formatDate(e.createdAt)}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
