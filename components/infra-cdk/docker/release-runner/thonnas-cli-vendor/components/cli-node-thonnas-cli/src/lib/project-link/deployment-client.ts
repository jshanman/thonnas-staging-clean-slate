/**
 * Client of `POST /api/v1/projects/:id/deployments` (FEAT-010 phase 1 server, phase 2 client; contract in
 * `test/fixtures/contracts/deployment.contract.json`). Every call has a hard time limit and a small bounded retry that never runs past the
 * shared {@link Deadline}, so a dead, slow or failing marketplace cannot hold a release back (AC-4.1). Network errors, timeouts, 429 and 5xx
 * are retried; everything else is final. A malformed success answer is never read as success. No secret is ever put in a message here.
 *
 * @usecase Project@1.0.0
 * @action report_deployment
 */

import { Deadline, attemptTimeoutMs } from './deadline';
import { describeNetworkError } from './project-link-client';
import { base, Envelope, readJson } from './purchase-plan-client';
import { keepMethodOnRedirect } from '../keep-method-on-redirect';

export interface DeploymentPackage {
  packageId: string;
  version: string;
}

export interface DeploymentBody {
  deploymentId: string;
  env: string;
  deployedAt: string;
  packages: DeploymentPackage[];
  restoresDeploymentId?: string;
  /** SHA-256 hex of the beacon secret; the secret itself never leaves the machine through this call. */
  secretHash?: string;
}

export type DeploymentOutcome =
  | { kind: 'recorded'; deploymentId: string; status: 'current' | 'superseded'; created: boolean }
  | { kind: 'ignored'; env: string }
  /** The id belongs to another project: it can never succeed. */
  | { kind: 'conflict' }
  | { kind: 'not_authenticated' }
  | { kind: 'project_not_found' }
  | { kind: 'rejected'; status: number; code: string; message?: string }
  | { kind: 'unavailable'; reason: string; status?: number };

export interface DeploymentRequest {
  registryUrl: string;
  projectId: string;
  token: string;
  body: DeploymentBody;
  deadline: Deadline;
  fetchImpl?: typeof fetch;
  /** Replaceable so tests need no real waiting. */
  sleepImpl?: (ms: number) => Promise<void>;
  attemptTimeoutMs?: number;
}

/** Waits before the first and second retry (milliseconds). */
export const RETRY_WAITS_MS: readonly number[] = [300, 900];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function readRecorded(json: unknown): DeploymentOutcome | null {
  const b = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  if (b.ignored === true) return { kind: 'ignored', env: typeof b.env === 'string' ? b.env : 'unknown' };
  if (typeof b.deploymentId !== 'string' || (b.status !== 'current' && b.status !== 'superseded') || typeof b.created !== 'boolean') return null;
  return { kind: 'recorded', deploymentId: b.deploymentId, status: b.status, created: b.created };
}

// @intent One attempt: a typed outcome, plus whether it is worth another try
async function attempt(req: DeploymentRequest, timeoutMs: number): Promise<{ outcome: DeploymentOutcome; retry: boolean }> {
  const doFetch = keepMethodOnRedirect(req.fetchImpl ?? fetch);
  const url = `${base(req.registryUrl)}/api/v1/projects/${encodeURIComponent(req.projectId)}/deployments`;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${req.token}` },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error: unknown) {
    return { outcome: { kind: 'unavailable', reason: describeNetworkError(error) }, retry: true };
  }

  const json = await readJson(res);
  const envelope = (json && typeof json === 'object' ? json : {}) as Envelope;
  const code = typeof envelope.error?.code === 'string' ? envelope.error.code : 'rejected';
  const message = typeof envelope.error?.message === 'string' ? envelope.error.message : undefined;

  if (res.status === 200 || res.status === 201) {
    const outcome = readRecorded(json);
    return outcome
      ? { outcome, retry: false }
      : { outcome: { kind: 'unavailable', reason: 'the marketplace sent an unexpected deployment response', status: res.status }, retry: false };
  }
  if (res.status === 401) return { outcome: { kind: 'not_authenticated' }, retry: false };
  // only the server's own "no such project" answer is final; a bare 404 (an older server without the route, a proxy) is kept for later
  if (res.status === 404) {
    return code === 'project_not_found'
      ? { outcome: { kind: 'project_not_found' }, retry: false }
      : { outcome: { kind: 'unavailable', reason: message ?? 'HTTP 404', status: 404 }, retry: false };
  }
  if (res.status === 409) return { outcome: { kind: 'conflict' }, retry: false };
  if (res.status === 429 || res.status >= 500) return { outcome: { kind: 'unavailable', reason: message ?? `HTTP ${res.status}`, status: res.status }, retry: true };
  return { outcome: { kind: 'rejected', status: res.status, code, message }, retry: false };
}

// @intent Post one deployment within the shared time budget; never throws
export async function postDeployment(req: DeploymentRequest): Promise<DeploymentOutcome> {
  const wait = req.sleepImpl ?? sleep;
  const perAttempt = req.attemptTimeoutMs ?? attemptTimeoutMs();
  let last: DeploymentOutcome = { kind: 'unavailable', reason: 'the time budget was used up' };
  for (let i = 0; i <= RETRY_WAITS_MS.length; i += 1) {
    if (req.deadline.expired()) return last;
    const { outcome, retry } = await attempt(req, Math.max(1, Math.min(perAttempt, req.deadline.remaining())));
    last = outcome;
    if (!retry || i === RETRY_WAITS_MS.length) return last;
    const pause = RETRY_WAITS_MS[i];
    if (req.deadline.remaining() <= pause) return last;
    await wait(pause);
  }
  return last;
}

