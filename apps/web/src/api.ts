export interface User {
  id: string;
  email: string;
  displayName: string;
}
export type Role = 'owner' | 'editor' | 'viewer';
export interface Workspace {
  id: string;
  name: string;
  role: Role;
}
export interface Member extends User {
  role: Role;
}

export class ApiError extends Error {
  readonly status: number;
  /** Problems with individual form fields, keyed by field name. */
  readonly fields: Record<string, string>;

  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

interface ErrorBody {
  error?: string;
  fields?: Record<string, string>;
}

/** Calls our API. The browser attaches the session cookie; scripts never see it. */
export async function api<T = void>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers: options.body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: options.body === undefined ? null : JSON.stringify(options.body),
      signal: options.signal ?? null,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError(0, 'Could not reach Sourcebound. Check your connection and try again.');
  }
  if (response.status === 204) return undefined as T;

  // A proxy can answer with an HTML error page, so the body may not be JSON.
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { error, fields } = (body ?? {}) as ErrorBody;
    throw new ApiError(
      response.status,
      error ?? 'Sourcebound is not responding properly. Please try again.',
      fields,
    );
  }
  return body as T;
}

export function toApiError(error: unknown): ApiError {
  return error instanceof ApiError ? error : new ApiError(0, 'Something went wrong.');
}
