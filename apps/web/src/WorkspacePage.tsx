import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, toApiError, type ApiError, type Member, type Role, type Workspace } from './api.ts';
import { useSession } from './session.ts';
import { Alert, Field, LoadError, Loading } from './ui.tsx';
import { useResource } from './useResource.ts';

const ROLE_HELP: Record<Role, string> = {
  owner: 'Manages members, and can do everything an editor can',
  editor: 'Can add documents',
  viewer: 'Can read, search and ask questions',
};
const ROLES = Object.keys(ROLE_HELP) as Role[];

export function WorkspacePage() {
  const { workspaceId } = useParams();
  const path = `/workspaces/${workspaceId}`;
  const [workspace, reload] = useResource<{ workspace: Workspace }>(path);

  if (workspace.state === 'loading') return <Loading label="Opening workspace…" />;
  if (workspace.state === 'error') {
    if (workspace.error.status !== 404) {
      return <LoadError error={workspace.error} onRetry={reload} />;
    }
    return (
      <>
        <h1>Workspace not found</h1>
        <p>It may have been deleted, or you may not be a member.</p>
        <Link to="/">Back to your workspaces</Link>
      </>
    );
  }

  const { name, role } = workspace.data.workspace;
  return (
    <>
      <title>{`${name} · Sourcebound`}</title>
      <h1>{name}</h1>
      <Members path={path} isOwner={role === 'owner'} onOwnRoleChange={reload} />
    </>
  );
}

interface MembersProps {
  path: string;
  isOwner: boolean;
  onOwnRoleChange: () => void;
}

// Hiding buttons from non-owners is only a convenience. The server decides.
function Members({ path, isOwner, onOwnRoleChange }: MembersProps) {
  const { user } = useSession();
  const navigate = useNavigate();
  const [members, reload] = useResource<{ members: Member[] }>(`${path}/members`);
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);

  async function change(run: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await run();
    } catch (e) {
      setError(toApiError(e));
    }
    setBusy(false);
    reload(); // after a failure too, so the page shows what is really saved
  }

  const setRole = (member: Member, role: Role) =>
    change(async () => {
      await api(`${path}/members/${member.id}`, { method: 'PATCH', body: { role } });
      if (member.id === user.id) onOwnRoleChange();
    });

  function remove(member: Member) {
    const leaving = member.id === user.id;
    const question = leaving
      ? 'Leave this workspace? An owner will have to add you back.'
      : `Remove ${member.displayName}? They will lose access to every document here.`;
    if (!window.confirm(question)) return;
    void change(async () => {
      await api(`${path}/members/${member.id}`, { method: 'DELETE' });
      if (leaving) await navigate('/');
    });
  }

  return (
    <section>
      <h2>Members</h2>
      {error && <Alert>{error.message}</Alert>}
      {members.state === 'loading' && <Loading label="Loading members…" />}
      {members.state === 'error' && <LoadError error={members.error} onRetry={reload} />}
      {members.state === 'ready' && (
        <ul className="rows">
          {members.data.members.map((member) => (
            <li key={member.id}>
              <div>
                <strong>{member.displayName}</strong>
                {member.id === user.id && ' (you)'}
                <span className="meta">{member.email}</span>
              </div>
              <div className="actions">
                {isOwner ? (
                  <select
                    aria-label={`Role for ${member.displayName}`}
                    value={member.role}
                    disabled={busy}
                    onChange={(event) => void setRole(member, event.target.value as Role)}
                  >
                    {ROLES.map((role) => (
                      <option key={role}>{role}</option>
                    ))}
                  </select>
                ) : (
                  <span>{member.role}</span>
                )}
                {(isOwner || member.id === user.id) && (
                  <button type="button" disabled={busy} onClick={() => remove(member)}>
                    {member.id === user.id ? 'Leave' : 'Remove'}
                    {member.id !== user.id && (
                      <span className="visually-hidden"> {member.displayName}</span>
                    )}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {isOwner && <AddMember path={path} onAdded={reload} />}
    </section>
  );
}

function AddMember({ path, onAdded }: { path: string; onAdded: () => void }) {
  const [role, setRole] = useState<Role>('viewer');
  const [error, setError] = useState<ApiError>();
  const [added, setAdded] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = new FormData(form).get('email');
    setBusy(true);
    setError(undefined);
    setAdded('');
    try {
      const { member } = await api<{ member: Member }>(`${path}/members`, {
        method: 'POST',
        body: { email, role },
      });
      form.reset();
      setAdded(`Added ${member.displayName}.`);
      onAdded();
    } catch (e) {
      setError(toApiError(e));
    }
    setBusy(false);
  }

  return (
    <>
      <h3>Add someone</h3>
      <form className="inline" onSubmit={(event) => void submit(event)} noValidate>
        <Field
          label="Email"
          name="email"
          type="email"
          autoComplete="off"
          error={error?.fields['email'] ?? error?.message}
        />
        <div className="field">
          <label htmlFor="new-role">Role</label>
          <select
            id="new-role"
            value={role}
            aria-describedby="new-role-help"
            onChange={(event) => setRole(event.target.value as Role)}
          >
            {ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </div>
        <button className="primary" disabled={busy}>
          Add member
        </button>
      </form>
      <p id="new-role-help" className="hint">
        {ROLE_HELP[role]}.
      </p>
      <p role="status">{added}</p>
    </>
  );
}
