import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, toApiError, type ApiError, type User } from './api.ts';
import { Alert, Field } from './ui.tsx';

interface Props {
  mode: 'sign-in' | 'sign-up';
  onSignedIn: (user: User) => void;
}

export function AuthPage({ mode, onSignedIn }: Props) {
  const isNew = mode === 'sign-up';
  const navigate = useNavigate();
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError(undefined);
    try {
      const path = isNew ? '/auth/register' : '/auth/login';
      const { user } = await api<{ user: User }>(path, { method: 'POST', body });
      onSignedIn(user);
      await navigate('/');
    } catch (e) {
      setError(toApiError(e));
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <header>
        <p className="wordmark">Sourcebound</p>
        <p className="lede">
          Ask your team’s documents a question. Get an answer that shows{' '}
          <mark>exactly where it came from</mark>.
        </p>
      </header>
      <form onSubmit={(event) => void submit(event)} noValidate>
        <h1>{isNew ? 'Create your account' : 'Sign in'}</h1>
        {error && <Alert>{error.message}</Alert>}
        {isNew && (
          <Field
            label="Name"
            name="displayName"
            autoComplete="name"
            error={error?.fields['displayName']}
          />
        )}
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="email"
          error={error?.fields['email']}
        />
        <Field
          label="Password"
          name="password"
          type="password"
          autoComplete={isNew ? 'new-password' : 'current-password'}
          {...(isNew ? { hint: 'At least 12 characters. A few random words work well.' } : {})}
          error={error?.fields['password']}
        />
        <button className="primary" disabled={busy}>
          {busy ? 'One moment…' : isNew ? 'Create account' : 'Sign in'}
        </button>
        <p>
          {isNew ? 'Already have an account? ' : 'New here? '}
          <Link to={isNew ? '/sign-in' : '/sign-up'}>
            {isNew ? 'Sign in' : 'Create an account'}
          </Link>
        </p>
      </form>
    </main>
  );
}
