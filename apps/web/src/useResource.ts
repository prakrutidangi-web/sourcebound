import { useCallback, useEffect, useState } from 'react';
import { api, toApiError, type ApiError } from './api.ts';

export type Resource<T> =
  { state: 'loading' } | { state: 'error'; error: ApiError } | { state: 'ready'; data: T };

/** Loads a path when the page opens or the path changes. `reload` fetches it again. */
export function useResource<T>(path: string): [Resource<T>, () => void] {
  const [loaded, setLoaded] = useState<{ path: string; resource: Resource<T> }>();
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<T>(path, { signal: controller.signal }).then(
      (data) => setLoaded({ path, resource: { state: 'ready', data } }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({ path, resource: { state: 'error', error: toApiError(error) } });
      },
    );
    return () => controller.abort();
  }, [path, version]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  // Never show data from the previous path while the new one loads.
  return [loaded?.path === path ? loaded.resource : { state: 'loading' }, reload];
}
