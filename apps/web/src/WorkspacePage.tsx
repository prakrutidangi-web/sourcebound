import { Link, NavLink, useParams } from 'react-router';
import type { Workspace } from './api.ts';
import { Documents } from './Documents.tsx';
import { Members } from './Members.tsx';
import { Search } from './Search.tsx';
import { LoadError, Loading } from './ui.tsx';
import { useResource } from './useResource.ts';

export function WorkspacePage({ tab }: { tab: 'documents' | 'search' | 'members' }) {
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

  const { id, name, role } = workspace.data.workspace;
  return (
    <>
      <title>{`${name} · Sourcebound`}</title>
      <h1>{name}</h1>
      <nav className="tabs" aria-label="Workspace">
        <NavLink to={`/w/${id}`} end>
          Documents
        </NavLink>
        <NavLink to={`/w/${id}/search`}>Search</NavLink>
        <NavLink to={`/w/${id}/members`}>Members</NavLink>
      </nav>
      {tab === 'documents' && <Documents workspacePath={path} canUpload={role !== 'viewer'} />}
      {tab === 'search' && <Search workspacePath={path} />}
      {tab === 'members' && (
        <Members path={path} isOwner={role === 'owner'} onOwnRoleChange={reload} />
      )}
    </>
  );
}
