import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError, TICKET_PRIORITIES, type TicketDetail } from '../api';
import { useAuth } from '../auth';
import { SearchHits, useKbSearch } from '../components/kb-ui';
import { PRIORITY_LABEL, buttonClass, inputClass } from '../components/ticket-ui';

export function NewTicketPage() {
  const { request } = useAuth();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  // Suggest existing answers while the customer types, before a ticket is filed.
  const related = useKbSearch(`${title} ${description}`.slice(0, 500), 3);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const create = useMutation({
    mutationFn: (body: Record<string, string>) =>
      request<TicketDetail>('/tickets', { method: 'POST', body }),
    onSuccess: (ticket) => {
      queryClient.setQueryData(['ticket', ticket.id], ticket);
      void queryClient.invalidateQueries({ queryKey: ['tickets'] });
      navigate(`/tickets/${ticket.id}`);
    },
  });

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    create.mutate(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>);
  };

  const details = create.error instanceof ApiError ? create.error.details : undefined;

  return (
    <section className="mx-auto max-w-2xl space-y-4">
      <Link to="/tickets" className="text-sm text-blue-700 hover:underline">
        ← Back to tickets
      </Link>
      <h2 className="text-xl font-semibold">New ticket</h2>
      <form onSubmit={onSubmit} className="space-y-4 rounded border bg-white p-4">
        <label className="block space-y-1">
          <span className="text-sm font-medium">Title</span>
          <input
            name="title"
            required
            minLength={3}
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={`${inputClass} w-full`}
          />
          {details?.title && <span className="text-xs text-red-600">{details.title.join(', ')}</span>}
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Describe the problem</span>
          <textarea
            name="description"
            required
            rows={6}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className={`${inputClass} w-full`}
          />
          {details?.description && <span className="text-xs text-red-600">{details.description.join(', ')}</span>}
        </label>
        {related.data && related.data.length > 0 && (
          <div className="space-y-2 rounded border border-sky-200 bg-sky-50 p-3">
            <p className="text-sm font-medium text-sky-900">These articles might already answer your question:</p>
            <SearchHits hits={related.data} />
          </div>
        )}
        <div className="flex flex-wrap gap-4">
          <label className="space-y-1">
            <span className="block text-sm font-medium">Priority</span>
            <select name="priority" defaultValue="medium" className={inputClass}>
              {TICKET_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium">Category (optional)</span>
            <input name="category" maxLength={50} placeholder="e.g. billing" className={inputClass} />
          </label>
        </div>
        {create.error && <p className="text-sm text-red-600">{create.error.message}</p>}
        <button disabled={create.isPending} className={buttonClass}>
          {create.isPending ? 'Creating…' : 'Create ticket'}
        </button>
      </form>
    </section>
  );
}
