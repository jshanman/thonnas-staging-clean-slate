/**
 * Ask the marketplace for the gates decided for the signed-in user (FEAT-005 AC-9.5). The CLI only ever talks to the marketplace, never to
 * the decision provider (AC-9.2). Never throws and prints nothing: a failed refresh means "keep what is stored".
 *
 * @usecase MonetizationFeatureGate@1.0.0
 */

import { CLI_VERSION } from '../cli-version';
import { base, readJson } from '../project-link/purchase-plan-client';
import { parseDecisions, type GateDecisions } from './decisions';

export const DECISIONS_TIMEOUT_MS = 5000;

export interface FetchDecisionsRequest {
  registryUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

// One `GET /api/v1/dynamic-params/decisions` with the bearer token and the CLI platform headers
// @intent Read the decided gates from the marketplace; null on any failure
export async function fetchDecisions(req: FetchDecisionsRequest): Promise<GateDecisions | null> {
  const headers: Record<string, string> = { Accept: 'application/json', Authorization: `Bearer ${req.token}`, 'x-thonnas-platform': 'cli' };
  if (CLI_VERSION) headers['x-thonnas-app-version'] = CLI_VERSION;
  try {
    const res = await (req.fetchImpl ?? fetch)(`${base(req.registryUrl)}/api/v1/dynamic-params/decisions`, { headers, signal: AbortSignal.timeout(req.timeoutMs ?? DECISIONS_TIMEOUT_MS) });
    if (!res.ok) return null;
    return parseDecisions(await readJson(res));
  } catch {
    return null;
  }
}

