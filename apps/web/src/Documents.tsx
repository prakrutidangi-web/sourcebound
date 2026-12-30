import { useEffect, useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { api, ApiError, toApiError, type DocumentDetails } from './api.ts';
import { STATUS_LABELS, fileSize, isUnfinished } from './documents.ts';
import { SharingFields, type SharingChoice } from './Sharing.tsx';
import { Alert, Field, LoadError, Loading } from './ui.tsx';
import { useResource } from './useResource.ts';

export function Documents(props: { workspacePath: string; canUpload: boolean }) {
  const { workspacePath, canUpload } = props;
  const [list, reload] = useResource<{ documents: DocumentDetails[] }>(
    `${workspacePath}/documents`,
  );

  // While something is processing, check again every two seconds.
  const waiting = list.state === 'ready' && list.data.documents.some(isUnfinished);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(reload, 2000);
    return () => clearInterval(timer);
  }, [waiting, reload]);

  return (
    <>
      {canUpload && <UploadForm workspacePath={workspacePath} onUploaded={reload} />}
      <section>
        <h2>Documents</h2>
        {list.state === 'loading' && <Loading label="Loading documents…" />}
        {list.state === 'error' && <LoadError error={list.error} onRetry={reload} />}
        {list.state === 'ready' &&
          (list.data.documents.length === 0 ? (
            <p className="empty">
              {canUpload
                ? 'No documents yet. Add a PDF, Markdown or text file above.'
                : 'There are no documents you can see here yet.'}
            </p>
          ) : (
            <ul className="rows" aria-live="polite">
              {list.data.documents.map((doc) => (
                <DocumentRow key={doc.id} doc={doc} />
              ))}
            </ul>
          ))}
      </section>
    </>
  );
}

function DocumentRow({ doc }: { doc: DocumentDetails }) {
  return (
    <li>
      <div>
        <Link to={`/d/${doc.id}`}>{doc.title}</Link>
        <span className="meta">
          {doc.uploadedBy ?? 'Former member'}, {new Date(doc.createdAt).toLocaleDateString()},{' '}
          {fileSize(doc.byteSize)}
        </span>
        {doc.errorMessage && <span className="field-error">{doc.errorMessage}</span>}
      </div>
      <div className="actions">
        {doc.visibility === 'restricted' && <span className="meta">Restricted</span>}
        <span className="status" data-status={doc.status}>
          {STATUS_LABELS[doc.status]}
        </span>
      </div>
    </li>
  );
}

const EVERYONE: SharingChoice = { visibility: 'workspace', sharedWith: [] };

function UploadForm(props: { workspacePath: string; onUploaded: () => void }) {
  const [sharing, setSharing] = useState(EVERYONE);
  const [title, setTitle] = useState('');
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get('file') as File;
    setDone('');
    if (!file.name) {
      setError(new ApiError(400, 'Choose a file.', { file: 'Choose a file.' }));
      return;
    }
    const body = new FormData();
    body.set('title', title);
    body.set('visibility', sharing.visibility);
    if (sharing.visibility === 'restricted') {
      for (const id of sharing.sharedWith) body.append('sharedWith', id);
    }
    body.set('file', file);
    setBusy(true);
    setError(undefined);
    try {
      await api(`${props.workspacePath}/documents`, { method: 'POST', body });
      form.reset();
      setDone(`Uploaded ${title}.`);
      setTitle('');
      setSharing(EVERYONE);
      props.onUploaded();
    } catch (e) {
      setError(toApiError(e));
    }
    setBusy(false);
  }

  return (
    <section>
      <h2>Add a document</h2>
      <form className="stack" onSubmit={(event) => void submit(event)} noValidate>
        <Field
          label="File"
          name="file"
          type="file"
          accept=".pdf,.md,.markdown,.txt"
          hint="PDF, Markdown or text, up to 10 MB"
          error={error?.fields['file']}
          onChange={(event) => {
            const name = event.target.files?.[0]?.name;
            if (name) setTitle(name.replace(/\.[^.]+$/, ''));
          }}
        />
        <Field
          label="Title"
          value={title}
          maxLength={300}
          error={error?.fields['title']}
          onChange={(event) => setTitle(event.target.value)}
        />
        <SharingFields workspacePath={props.workspacePath} value={sharing} onChange={setSharing} />
        {error && Object.keys(error.fields).length === 0 && <Alert>{error.message}</Alert>}
        <button className="primary" disabled={busy}>
          {busy ? 'Uploading…' : 'Upload'}
        </button>
        <p role="status">{done}</p>
      </form>
    </section>
  );
}
