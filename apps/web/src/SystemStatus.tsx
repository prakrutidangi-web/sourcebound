import { useCallback, useEffect, useState } from 'react';

type State = 'checking' | 'ok' | 'unavailable';
interface Status {
  api: State;
  database: State;
  ai: State;
}

const CHECKING: Status = { api: 'checking', database: 'checking', ai: 'checking' };
const API_DOWN: Status = { api: 'unavailable', database: 'unavailable', ai: 'unavailable' };
const LABELS = { checking: 'Checking…', ok: 'Working', unavailable: 'Not reachable' };
const SERVICES = [
  ['api', 'API'],
  ['database', 'Database'],
  ['ai', 'AI service'],
] as const;

async function fetchStatus(signal?: AbortSignal): Promise<Status> {
  const response = await fetch('/api/health', { signal });
  // A 503 still has a useful body: it says which part is down.
  const body = (await response.json()) as { checks: { database: State; ai: State } };
  return { api: 'ok', ...body.checks };
}

/** Temporary page that shows the services can reach each other. Stage 2 replaces it. */
export function SystemStatus() {
  const [status, setStatus] = useState(CHECKING);

  const load = useCallback((signal?: AbortSignal) => {
    fetchStatus(signal).then(setStatus, () => {
      if (!signal?.aborted) setStatus(API_DOWN);
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <main>
      <h1>Sourcebound</h1>
      <p>Setup check: can the services reach each other?</p>
      <dl aria-live="polite">
        {SERVICES.map(([key, name]) => (
          <div key={key}>
            <dt>{name}</dt>
            <dd data-state={status[key]}>{LABELS[status[key]]}</dd>
          </div>
        ))}
      </dl>
      <button
        type="button"
        onClick={() => {
          setStatus(CHECKING);
          load();
        }}
      >
        Check again
      </button>
    </main>
  );
}
