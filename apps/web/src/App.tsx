import { useState } from 'react';
import { Link, Navigate, Outlet, Route, Routes } from 'react-router';
import { api, toApiError, type ApiError, type User } from './api.ts';
import { AuthPage } from './AuthPage.tsx';
import { DocumentPage } from './DocumentPage.tsx';
import { SessionContext, useSession } from './session.ts';
import { Alert, LoadError, Loading } from './ui.tsx';
import { useResource } from './useResource.ts';
import { WorkspacePage } from './WorkspacePage.tsx';
import { WorkspacesPage } from './WorkspacesPage.tsx';

export function App() {
  const [me, reload] = useResource<{ user: User }>('/auth/me');
  // Set when someone signs in or out here. Until then, trust what the server said.
  const [override, setOverride] = useState<User | null>();

  if (me.state === 'loading') return <Loading label="Opening Sourcebound…" />;
  if (me.state === 'error' && me.error.status !== 401 && override === undefined) {
    return (
      <main>
        <LoadError error={me.error} onRetry={reload} />
      </main>
    );
  }
  const user = override === undefined ? (me.state === 'ready' ? me.data.user : null) : override;

  if (!user) {
    return (
      <Routes>
        <Route
          path="/sign-up"
          element={<AuthPage key="up" mode="sign-up" onSignedIn={setOverride} />}
        />
        <Route
          path="/sign-in"
          element={<AuthPage key="in" mode="sign-in" onSignedIn={setOverride} />}
        />
        <Route path="*" element={<Navigate to="/sign-in" replace />} />
      </Routes>
    );
  }

  const signOut = async () => {
    await api('/auth/logout', { method: 'POST' });
    setOverride(null);
  };
  return (
    <SessionContext value={{ user, signOut }}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<WorkspacesPage />} />
          <Route path="/w/:workspaceId" element={<WorkspacePage tab="documents" />} />
          <Route path="/w/:workspaceId/search" element={<WorkspacePage tab="search" />} />
          <Route path="/w/:workspaceId/members" element={<WorkspacePage tab="members" />} />
          <Route path="/d/:documentId" element={<DocumentPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </SessionContext>
  );
}

function Layout() {
  const { user, signOut } = useSession();
  const [error, setError] = useState<ApiError>();
  return (
    <>
      <header className="bar">
        <Link to="/" className="wordmark">
          Sourcebound
        </Link>
        <span className="who">{user.displayName}</span>
        <button
          type="button"
          onClick={() => void signOut().catch((e: unknown) => setError(toApiError(e)))}
        >
          Sign out
        </button>
      </header>
      <main>
        {error && <Alert>You are still signed in. {error.message}</Alert>}
        <Outlet />
      </main>
    </>
  );
}
