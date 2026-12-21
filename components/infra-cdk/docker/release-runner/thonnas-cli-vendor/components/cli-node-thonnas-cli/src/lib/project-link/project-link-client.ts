/**
 * HTTP client for the marketplace project endpoints: resolve a project by name (`POST /api/v1/project-links`)
 * and rename one (`PATCH /api/v1/projects/:id`).
 *
 * Request/response shapes follow the shared contract fixture
 * (`project-link.contract.json` in the marketplace API repo). The API's message text is shown
 * to the user verbatim as guidance; ids are never parsed out of it.
 *
 * @usecase Project@1.0.0
 * @action link
 */

import { keepMethodOnRedirect } from '../keep-method-on-redirect';

export interface LinkedProjectView {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  lastActiveAt: string;
}

export interface ProjectLinkResult {
  project: LinkedProjectView;
  /** true when a new project was created, false when an existing one was linked. */
  created: boolean;
}

export type ProjectLinkErrorKind =
  | 'not_authenticated'
  | 'unreachable'
  | 'duplicate_name'
  | 'not_found'
  | 'invalid_request'
  | 'server_error'
  | 'bad_response';

// @intent One error type so the command maps every failure to a clear message and exit code
export class ProjectLinkError extends Error {
  constructor(
    public readonly kind: ProjectLinkErrorKind,
    message: string,
    public readonly status?: number,
    public readonly apiCode?: string,
  ) {
    super(message);
    this.name = 'ProjectLinkError';
  }
}

export interface ProjectLinkRequest {
  registryUrl: string;
  token: string;
  /** The project's name: the marketplace returns the account's project of that name, creating it the first time. */
  name?: string;
  /** An existing project of the account by id (older flows; the name is the key). */
  projectId?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function endpoint(registryUrl: string): string {
  return `${registryUrl.trim().replace(/\/+$/, '')}/api/v1/project-links`;
}

// @intent Never trust the body shape: an unexpected 200 must not be written to local state
function isResult(body: unknown): body is ProjectLinkResult {
  const b = body as Partial<ProjectLinkResult> | null;
  return (
    !!b &&
    typeof b.created === 'boolean' &&
    !!b.project &&
    typeof b.project.id === 'string' &&
    typeof b.project.name === 'string'
  );
}

interface ApiEnvelope {
  error?: { code?: string; message?: unknown };
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

// @intent Node's fetch hides the useful code (ECONNREFUSED, ENOTFOUND, timeout) inside `cause`, sometimes nested in an AggregateError
export function describeNetworkError(error: unknown): string {
  const e = error as {
    name?: string;
    code?: string;
    cause?: { code?: string; message?: string; errors?: Array<{ code?: string }> };
  };
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timed out';
  return e?.cause?.code ?? e?.cause?.errors?.find((x) => x?.code)?.code ?? e?.code ?? e?.cause?.message ?? 'network error';
}

// @intent Resolve the account's project by name (or id); throws ProjectLinkError and writes nothing locally
export async function requestProjectLink(req: ProjectLinkRequest): Promise<ProjectLinkResult> {
  if (req.name === undefined && req.projectId === undefined) {
    throw new ProjectLinkError('invalid_request', 'Provide a project name, a project id, or both.');
  }
  const doFetch = keepMethodOnRedirect(req.fetchImpl ?? fetch);
  const body = { ...(req.projectId !== undefined ? { projectId: req.projectId } : {}), ...(req.name !== undefined ? { name: req.name } : {}) };

  let res: Response;
  try {
    res = await doFetch(endpoint(req.registryUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${req.token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(req.timeoutMs ?? 15000),
    });
  } catch (error: unknown) {
    throw new ProjectLinkError(
      'unreachable',
      `Could not reach the marketplace at ${req.registryUrl} (${describeNetworkError(error)}). ` +
        'Check your connection and registry setting, then try again. No project was created or linked.',
    );
  }

  const json = await readJson(res);
  const envelope = (json ?? {}) as ApiEnvelope;
  const apiCode: string | undefined = envelope.error?.code;
  const apiMessage: string | undefined = typeof envelope.error?.message === 'string' ? envelope.error.message : undefined;

  if (res.status === 401 || res.status === 403) {
    throw new ProjectLinkError(
      'not_authenticated',
      'Not authenticated with the marketplace (your login may be missing or expired). Run `thonnas login`, then try again. No project was created or linked.',
      res.status,
      apiCode,
    );
  }
  if (res.status === 409 && apiCode === 'project_name_taken') {
    throw new ProjectLinkError(
      'duplicate_name',
      apiMessage ?? 'You already have a project with this name. Choose another name.',
      409,
      apiCode,
    );
  }
  if (res.status === 404) {
    throw new ProjectLinkError('not_found', apiMessage ?? 'That project was not found in your account.', 404, apiCode);
  }
  if (res.status === 400) {
    throw new ProjectLinkError('invalid_request', apiMessage ?? 'The marketplace rejected the request.', 400, apiCode);
  }
  if (!res.ok) {
    throw new ProjectLinkError(
      'server_error',
      `The marketplace returned an error (HTTP ${res.status}). Try again later. No project was created or linked.`,
      res.status,
      apiCode,
    );
  }
  if (!isResult(json)) {
    throw new ProjectLinkError(
      'bad_response',
      'The marketplace sent an unexpected response; nothing was linked. Update the CLI or contact support.',
      res.status,
    );
  }
  return json;
}

export interface ProjectRenameRequest {
  registryUrl: string;
  token: string;
  projectId: string;
  name: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// @intent Rename the account's project on the marketplace; same error mapping as the resolve call, and nothing is written locally
export async function requestProjectRename(req: ProjectRenameRequest): Promise<LinkedProjectView> {
  const doFetch = keepMethodOnRedirect(req.fetchImpl ?? fetch);
  let res: Response;
  try {
    res = await doFetch(`${req.registryUrl.trim().replace(/\/+$/, '')}/api/v1/projects/${encodeURIComponent(req.projectId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${req.token}` },
      body: JSON.stringify({ name: req.name }),
      signal: AbortSignal.timeout(req.timeoutMs ?? 15000),
    });
  } catch (error: unknown) {
    throw new ProjectLinkError('unreachable', `Could not reach the marketplace at ${req.registryUrl} (${describeNetworkError(error)}). Nothing was renamed.`);
  }
  const json = await readJson(res);
  const envelope = (json ?? {}) as ApiEnvelope;
  const apiCode: string | undefined = envelope.error?.code;
  const apiMessage: string | undefined = typeof envelope.error?.message === 'string' ? envelope.error.message : undefined;
  if (res.status === 401 || res.status === 403) {
    throw new ProjectLinkError('not_authenticated', 'Not authenticated with the marketplace (your login may be missing or expired). Run `thonnas login`, then try again. Nothing was renamed.', res.status, apiCode);
  }
  if (res.status === 409) throw new ProjectLinkError('duplicate_name', apiMessage ?? 'You already have a project with this name. Choose another name.', 409, apiCode);
  if (res.status === 404) throw new ProjectLinkError('not_found', apiMessage ?? 'That project was not found in your account.', 404, apiCode);
  if (res.status === 400) throw new ProjectLinkError('invalid_request', apiMessage ?? 'The marketplace rejected the name.', 400, apiCode);
  if (!res.ok) throw new ProjectLinkError('server_error', `The marketplace returned an error (HTTP ${res.status}). Try again later. Nothing was renamed.`, res.status, apiCode);
  // accept the view bare or under `data`, so an envelope around a success does not read as a failure
  const view = ((json as { data?: unknown } | null)?.data ?? json) as Partial<LinkedProjectView> | null;
  if (!view || typeof view.id !== 'string' || typeof view.name !== 'string') {
    throw new ProjectLinkError('bad_response', 'The marketplace sent an unexpected response to the rename. Check the project name on the marketplace before trying again.', res.status);
  }
  return view as LinkedProjectView;
}

