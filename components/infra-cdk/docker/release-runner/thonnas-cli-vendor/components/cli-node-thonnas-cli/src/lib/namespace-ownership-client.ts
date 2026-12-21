// @usecase Namespace@1.0.0
// @intent Ask the marketplace which namespaces the signed-in developer owns, and say plainly when it cannot be asked.
import axios from 'axios';
import { canonicalScope } from './package-scope';

export type OwnedScopesResult =
  | { status: 'ok'; scopes: string[] }
  | { status: 'unauthorized' }
  | { status: 'unreachable'; reason: string };

/** GET {registry}/api/v1/namespaces/mine. Never throws: every failure is a status the caller can act on (AC-4.3). */
export async function fetchOwnedScopes(opts: { registryUrl: string; token?: string | null; timeoutMs?: number }): Promise<OwnedScopesResult> {
  if (!opts.token) return { status: 'unreachable', reason: 'not signed in' };
  const url = `${opts.registryUrl.replace(/\/+$/, '')}/api/v1/namespaces/mine`;
  try {
    const res = await axios.get(url, {
      headers: { Authorization: `Bearer ${opts.token}` },
      timeout: opts.timeoutMs ?? 5000,
      validateStatus: () => true,
    });
    if (res.status === 401) return { status: 'unauthorized' };
    if (res.status !== 200) return { status: 'unreachable', reason: `the marketplace answered ${res.status}` };
    const raw = res.data?.namespaces ?? res.data?.data?.namespaces;
    if (!Array.isArray(raw)) return { status: 'unreachable', reason: 'unexpected answer from the marketplace' };
    const scopes = raw
      .map((n: unknown) => (typeof n === 'string' ? n : (n as { scope?: unknown })?.scope))
      .filter((s: unknown): s is string => typeof s === 'string')
      .map(canonicalScope);
    return { status: 'ok', scopes };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { status: 'unreachable', reason: msg };
  }
}

