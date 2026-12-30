import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, toApiError, type ApiError, type Workspace } from './api.ts';
import { Alert, Field, LoadError, Loading } from './ui.tsx';
import { useResource } from './useResource.ts';

type ListedWorkspace = Workspace & { memberCount: number };

export function WorkspacesPage() {
  const [list, reload] = useResource<{ workspaces: ListedWorkspace[] }>('/workspaces');

  return (
    <>
      <title>Workspaces · Sourcebound</title>
      <h1>Workspaces</h1>
      {list.state === 'loading' && <Loading label="Loading your workspaces…" />}
      {list.state === 'error' && <LoadError error={list.error} onRetry={reload} />}
      {list.state === 'ready' &&
        (list.data.workspaces.length === 0 ? (
          <p className="empty">
            You are not in a workspace yet. Create one below, or ask a workspace owner to add you by
            email.
          </p>
        ) : (
          <ul className="rows">
            {list.data.workspaces.map((w) => (
              <li key={w.id}>
                <Link to={`/w/${w.id}`}>{w.name}</Link>
                <span className="meta">
                  {w.memberCount === 1 ? '1 member' : `${w.memberCount} members`}, you are{' '}
                  {w.role === 'viewer' ? 'a' : 'an'} {w.role}
                </span>
              </li>
            ))}
          </ul>
        ))}
      <NewWorkspace />
    </>
  );
}

function NewWorkspace() {
  const navigate = useNavigate();
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError(undefined);
    try {
      const { workspace } = await api<{ workspace: Workspace }>('/workspaces', {
        method: 'POST',
        body,
      });
      await navigate(`/w/${workspace.id}`);
    } catch (e) {
      setError(toApiError(e));
      setBusy(false);
    }
  }

  return (
    <section>
      <h2>New workspace</h2>
      <form className="inline" onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Name" name="name" maxLength={100} error={error?.fields['name']} />
        <button className="primary" disabled={busy}>
          Create workspace
        </button>
      </form>
      {error && !error.fields['name'] && <Alert>{error.message}</Alert>}
    </section>
  );
}
