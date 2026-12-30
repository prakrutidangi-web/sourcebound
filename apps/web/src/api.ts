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

export type Visibility = 'workspace' | 'restricted';
export interface DocumentDetails {
  id: string;
  workspaceId: string;
  title: string;
  visibility: Visibility;
  status: 'pending' | 'processing' | 'ready' | 'failed';
  errorMessage: string | null;
  mediaType: string;
  byteSize: number;
  createdAt: string;
  uploadedBy: string | null;
  canManage: boolean;
}
/** Positions count Unicode characters, as Python and PostgreSQL do. JavaScript differs. */
export interface DocumentText {
  content: string;
  pages: { number: number; start: number; end: number }[];
}

/** A passage found by search. Text files have no page. */
export interface SearchResult {
  id: number;
  documentId: string;
  title: string;
  start: number;
  end: number;
  content: string;
  page: number | null;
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
  const { body: input } = options;
  const isJson = input !== undefined && !(input instanceof FormData);
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      // For FormData the browser writes the header itself.
      headers: isJson ? { 'Content-Type': 'application/json' } : {},
      body: input instanceof FormData ? input : isJson ? JSON.stringify(input) : null,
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
