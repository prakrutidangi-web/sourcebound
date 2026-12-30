import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router';
import { api, toApiError, type ApiError, type SearchResult } from './api.ts';
import { Alert, Field } from './ui.tsx';

export function Search({ workspacePath }: { workspacePath: string }) {
  const [question, setQuestion] = useState('');
  const [results, setResults] = useState<SearchResult[]>();
  const [error, setError] = useState<ApiError>();
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(undefined);
    setResults(undefined);
    try {
      const body = { question };
      const found = await api<{ results: SearchResult[] }>(`${workspacePath}/search`, {
        method: 'POST',
        body,
      });
      setResults(found.results);
    } catch (e) {
      setError(toApiError(e));
    }
    setBusy(false);
  }

  return (
    <section>
      <h2>Search</h2>
      <form className="stack" role="search" onSubmit={(event) => void submit(event)} noValidate>
        <Field
          label="Question or words"
          type="search"
          value={question}
          maxLength={2000}
          error={error?.fields['question']}
          onChange={(event) => setQuestion(event.target.value)}
        />
        {error && Object.keys(error.fields).length === 0 && <Alert>{error.message}</Alert>}
        <button className="primary" disabled={busy}>
          {busy ? 'Searching…' : 'Search'}
        </button>
      </form>
      <p role="status" className="meta">
        {results &&
          (results.length === 0
            ? 'No passages found. There are no processed documents here that you can see.'
            : `The ${results.length} closest passages, best first. They may not answer your question.`)}
      </p>
      {results && results.length > 0 && (
        <ol className="results">
          {results.map((result) => (
            <li key={result.id}>
              <Link to={`/d/${result.documentId}`}>{result.title}</Link>
              {result.page !== null && <span className="meta"> Page {result.page}</span>}
              <p>{result.content}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
