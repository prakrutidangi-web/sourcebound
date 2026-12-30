import { lazy, Suspense, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, toApiError, type ApiError, type DocumentDetails, type DocumentText } from './api.ts';
import { isUnfinished } from './documents.ts';
import { SharingFields, type SharingChoice } from './Sharing.tsx';
import { Alert, LoadError, Loading } from './ui.tsx';
import { useResource } from './useResource.ts';

// The PDF library is large, so it is only downloaded when someone opens a PDF.
const PdfPages = lazy(() => import('./PdfPages.tsx'));

interface Loaded {
  document: DocumentDetails;
  /** Only sent to the person who can change it. */
  sharedWith?: string[];
}

export function DocumentPage() {
  const { documentId } = useParams();
  const path = `/documents/${documentId}`;
  const [loaded, reload] = useResource<Loaded>(path);

  const waiting = loaded.state === 'ready' && isUnfinished(loaded.data.document);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(reload, 2000);
    return () => clearInterval(timer);
  }, [waiting, reload]);

  if (loaded.state === 'loading') return <Loading label="Opening document…" />;
  if (loaded.state === 'error') {
    if (loaded.error.status !== 404) return <LoadError error={loaded.error} onRetry={reload} />;
    return (
      <>
        <h1>Document not found</h1>
        <p>It may have been deleted, or it may not be shared with you.</p>
        <Link to="/">Back to your workspaces</Link>
      </>
    );
  }

  const { document: doc, sharedWith } = loaded.data;
  return (
    <article>
      <title>{`${doc.title} · Sourcebound`}</title>
      <Link to={`/w/${doc.workspaceId}`}>All documents</Link>
      <h1>{doc.title}</h1>
      <p className="meta">
        Added by {doc.uploadedBy ?? 'a former member'} on{' '}
        {new Date(doc.createdAt).toLocaleDateString()}.{' '}
        {doc.visibility === 'restricted' ? 'Restricted.' : 'Visible to the whole workspace.'}{' '}
        <a href={`/api${path}/file`}>Download original</a>
      </p>
      {doc.canManage && (
        <Manage
          key={`${doc.visibility}:${sharedWith?.join()}`} // start again from what was saved
          doc={doc}
          sharedWith={sharedWith ?? []}
          onSaved={reload}
        />
      )}
      {isUnfinished(doc) && <Loading label="Reading this document. This page updates itself." />}
      {doc.status === 'failed' && <Alert>{doc.errorMessage}</Alert>}
      {doc.status === 'ready' && (
        <Content path={path} isPdf={doc.mediaType === 'application/pdf'} />
      )}
    </article>
  );
}

function Content({ path, isPdf }: { path: string; isPdf: boolean }) {
  const [view, setView] = useState<'pages' | 'text'>(isPdf ? 'pages' : 'text');
  return (
    <>
      {isPdf && (
        <div className="views" role="group" aria-label="View">
          <button type="button" aria-pressed={view === 'pages'} onClick={() => setView('pages')}>
            Original pages
          </button>
          <button type="button" aria-pressed={view === 'text'} onClick={() => setView('text')}>
            Extracted text
          </button>
        </div>
      )}
      {view === 'pages' ? (
        <Suspense fallback={<Loading label="Loading pages…" />}>
          <PdfPages url={`/api${path}/file`} />
        </Suspense>
      ) : (
        <TextView path={path} />
      )}
    </>
  );
}

function TextView({ path }: { path: string }) {
  const [text, reload] = useResource<DocumentText>(`${path}/text`);
  if (text.state === 'loading') return <Loading label="Loading text…" />;
  if (text.state === 'error') return <LoadError error={text.error} onRetry={reload} />;

  const { content, pages } = text.data;
  if (pages.length === 0) return <div className="paper text">{content}</div>;
  // Array.from splits by Unicode character, matching how the positions were counted.
  // content.slice(start, end) would drift after the first emoji.
  const characters = Array.from(content);
  return pages.map((page) => (
    <section key={page.number} className="paper text" aria-label={`Page ${page.number}`}>
      {characters.slice(page.start, page.end).join('') || (
        <span className="meta">This page has no text.</span>
      )}
    </section>
  ));
}

function Manage(props: { doc: DocumentDetails; sharedWith: string[]; onSaved: () => void }) {
  const { doc, onSaved } = props;
  const navigate = useNavigate();
  const saved: SharingChoice = { visibility: doc.visibility, sharedWith: props.sharedWith };
  const [sharing, setSharing] = useState(saved);
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (e) {
      setError(toApiError(e));
    }
    setBusy(false);
  }

  const save = () =>
    run(async () => {
      await api(`/documents/${doc.id}/sharing`, { method: 'PUT', body: sharing });
      onSaved();
    });
  function remove() {
    if (!window.confirm(`Delete “${doc.title}”? This cannot be undone.`)) return;
    void run(async () => {
      await api(`/documents/${doc.id}`, { method: 'DELETE' });
      await navigate(`/w/${doc.workspaceId}`);
    });
  }

  return (
    <details className="manage">
      <summary>Sharing and deletion</summary>
      <SharingFields
        workspacePath={`/workspaces/${doc.workspaceId}`}
        value={sharing}
        onChange={setSharing}
      />
      {error && <Alert>{error.message}</Alert>}
      <div className="actions">
        <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
          Save sharing
        </button>
        <button type="button" className="danger" disabled={busy} onClick={remove}>
          Delete document
        </button>
      </div>
    </details>
  );
}
