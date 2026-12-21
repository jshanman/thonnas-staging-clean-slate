/**
 * Client of `POST /api/v1/projects/:id/heartbeats` (FEAT-003 Phase 5b, US-52, US-53). After a successful production deploy the CLI
 * reports which packages the project holds; the server ends the recurring subscriptions that are no longer in a production manifest and
 * continues the ones listed again. This client sends `{env, packages:[{packageId, version}]}`, reads the contract in
 * `test/fixtures/contracts/heartbeat.contract.json` and returns one typed outcome. A malformed answer is never read as success, and
 * fields the client does not know are ignored.
 *
 * @usecase Project@1.0.0
 * @action send_heartbeat
 */

import { base, Envelope, readJson } from './purchase-plan-client';
import { attemptTimeoutMs } from './deadline';
import { describeNetworkError } from './project-link-client';
import { keepMethodOnRedirect } from '../keep-method-on-redirect';

export interface HeartbeatPackage {
  packageId: string;
  version: string;
}

export type HeartbeatAction = 'ending' | 'reactivated' | 'unchanged' | 'failed';

export interface HeartbeatPackageResult {
  packageId: string;
  action: HeartbeatAction;
  /** ISO date, only with `ending`. */
  endsAt?: string;
}

export type HeartbeatOutcome =
  | { kind: 'recorded'; env: string; results: HeartbeatPackageResult[] }
  | { kind: 'ignored'; env: string }
  | { kind: 'not_authenticated' }
  | { kind: 'project_not_found' }
  | { kind: 'invalid_manifest'; code: string; message?: string }
  | { kind: 'too_many_packages'; message?: string }
  | { kind: 'unavailable'; reason: string; status?: number };

export interface HeartbeatRequest {
  registryUrl: string;
  projectId: string;
  token: string;
  env: string;
  packages: HeartbeatPackage[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const ACTIONS: readonly string[] = ['ending', 'reactivated', 'unchanged', 'failed'];

// @intent Read the per-package results; null when the block is malformed, an unknown action is skipped
function toResults(raw: unknown): HeartbeatPackageResult[] | null {
  if (!Array.isArray(raw)) return null;
  const results: HeartbeatPackageResult[] = [];
  for (const item of raw) {
    const r = (item ?? {}) as Record<string, unknown>;
    if (typeof r.packageId !== 'string' || typeof r.action !== 'string') return null;
    if (!ACTIONS.includes(r.action)) continue;
    if (r.action === 'ending') {
      if (typeof r.endsAt !== 'string' || Number.isNaN(Date.parse(r.endsAt))) return null;
      results.push({ packageId: r.packageId, action: 'ending', endsAt: r.endsAt });
    } else {
      results.push({ packageId: r.packageId, action: r.action as HeartbeatAction });
    }
  }
  return results;
}

// @intent Send the project manifest to the marketplace and map every answer to a typed outcome
export async function sendHeartbeat(req: HeartbeatRequest): Promise<HeartbeatOutcome> {
  const doFetch = keepMethodOnRedirect(req.fetchImpl ?? fetch);
  const url = `${base(req.registryUrl)}/api/v1/projects/${encodeURIComponent(req.projectId)}/heartbeats`;
  let res: Response;
  try {
    res = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${req.token}` },
      body: JSON.stringify({ env: req.env, packages: req.packages.map((p) => ({ packageId: p.packageId, version: p.version })) }),
      signal: AbortSignal.timeout(req.timeoutMs ?? attemptTimeoutMs()),
    });
  } catch (error: unknown) {
    return { kind: 'unavailable', reason: describeNetworkError(error) };
  }

  const json = await readJson(res);
  const body = (json && typeof json === 'object' ? json : {}) as Envelope & Record<string, unknown>;
  const code = typeof body.error?.code === 'string' ? body.error.code : undefined;
  const message = typeof body.error?.message === 'string' ? body.error.message : undefined;

  if (res.status === 200 || res.status === 201) {
    const results = toResults(body.results);
    if (body.recorded !== true || typeof body.env !== 'string' || typeof body.ignored !== 'boolean' || !results) {
      return { kind: 'unavailable', reason: 'the marketplace sent an unexpected heartbeat response', status: res.status };
    }
    return body.ignored ? { kind: 'ignored', env: body.env } : { kind: 'recorded', env: body.env, results };
  }
  if (res.status === 401) return { kind: 'not_authenticated' };
  if (res.status === 404) return { kind: 'project_not_found' };
  if (res.status === 413) return { kind: 'too_many_packages', message };
  if (res.status === 400) return { kind: 'invalid_manifest', code: code ?? 'invalid_manifest', message };
  return { kind: 'unavailable', reason: message ?? `HTTP ${res.status}`, status: res.status };
}

