import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../api';
import { useAuth } from '../auth';

function Field(props: {
  label: string;
  name: string;
  type?: string;
  hint?: string;
  error?: string[];
  autoComplete?: string;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{props.label}</span>
      <input
        name={props.name}
        type={props.type ?? 'text'}
        required
        autoComplete={props.autoComplete}
        className="w-full rounded border border-slate-300 px-3 py-2 focus:border-blue-500 focus:outline-none"
      />
      {props.hint && <span className="block text-xs text-slate-500">{props.hint}</span>}
      {props.error && <span className="block text-xs text-red-600">{props.error.join(', ')}</span>}
    </label>
  );
}

function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-sm rounded-lg border bg-white p-6 shadow-sm">
      <h2 className="mb-4 text-xl font-semibold">{title}</h2>
      {children}
    </div>
  );
}

function useSubmit(action: (data: Record<string, string>) => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      await action(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      if (err instanceof ApiError && err.details) setFieldErrors(err.details);
    } finally {
      setBusy(false);
    }
  };
  return { onSubmit, error, fieldErrors, busy };
}

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const { onSubmit, error, busy } = useSubmit(async (d) => {
    await login({ tenantSlug: d.tenantSlug, email: d.email, password: d.password });
    navigate(from, { replace: true });
  });

  return (
    <AuthCard title="Log in">
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label="Company ID" name="tenantSlug" hint="The short name your company registered with, e.g. acme" />
        <Field label="Email" name="email" type="email" autoComplete="email" />
        <Field label="Password" name="password" type="password" autoComplete="current-password" />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy} className="w-full rounded bg-blue-600 py-2 font-medium text-white disabled:opacity-50">
          {busy ? 'Logging in…' : 'Log in'}
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        New company? <Link className="text-blue-600 underline" to="/register">Register it</Link>
      </p>
    </AuthCard>
  );
}

export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const { onSubmit, error, fieldErrors, busy } = useSubmit(async (d) => {
    await register({
      companyName: d.companyName,
      slug: d.slug,
      adminName: d.adminName,
      email: d.email,
      password: d.password,
    });
    navigate('/', { replace: true });
  });

  return (
    <AuthCard title="Register your company">
      <form onSubmit={onSubmit} className="space-y-4">
        <Field label="Company name" name="companyName" error={fieldErrors.companyName} />
        <Field label="Company ID" name="slug" hint="3-40 lowercase letters, digits or dashes" error={fieldErrors.slug} />
        <Field label="Your name" name="adminName" error={fieldErrors.adminName} />
        <Field label="Email" name="email" type="email" autoComplete="email" error={fieldErrors.email} />
        <Field label="Password" name="password" type="password" autoComplete="new-password" hint="At least 8 characters" error={fieldErrors.password} />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy} className="w-full rounded bg-blue-600 py-2 font-medium text-white disabled:opacity-50">
          {busy ? 'Creating…' : 'Create company'}
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        Already registered? <Link className="text-blue-600 underline" to="/login">Log in</Link>
      </p>
    </AuthCard>
  );
}
