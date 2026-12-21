// @usecase Namespace@1.0.0
// @intent The one check every pack and publish command runs: name shape, then ownership; offline means warn and continue.
import { AuthTokenResolver } from './auth-token-resolver';
import { fetchOwnedScopes } from './namespace-ownership-client';
import { checkPackageName, isOwned, notOwnedMessage } from './package-scope';

/** Roles from the token's payload, for wording only: the marketplace decides, and never trusts this. */
export function tokenIsSuperAdmin(token: string | null | undefined): boolean {
  if (!token) return false;
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return JSON.stringify(payload?.roles ?? []).includes('super-admin');
  } catch {
    return false;
  }
}

export type ScopeVerdict =
  | { ok: true; scope: string; name: string; fullName: string; warning?: string }
  | { ok: false; message: string };

/**
 * AC-4.1 shape (always), AC-4.2 ownership (when signed in and the marketplace answers),
 * AC-4.3 warn and continue when it cannot be asked, AC-4.6 no default scope.
 */
export async function checkManifestScope(name: unknown, opts: { registryUrl?: string; skipOwnership?: boolean } = {}): Promise<ScopeVerdict> {
  // an unreadable token store must never fail a build: treat it as signed out
  let token: string | null = null;
  try { token = await AuthTokenResolver.resolveToken(); } catch { token = null; }
  let owned: string[] | undefined;
  let warning: string | undefined;
  if (!opts.skipOwnership && opts.registryUrl) {
    const r = await fetchOwnedScopes({ registryUrl: opts.registryUrl, token });
    if (r.status === 'ok') owned = r.scopes;
    else if (r.status === 'unauthorized') warning = 'Your sign-in was not accepted, so ownership of the namespace could not be checked. Run `thonnas login`.';
    else if (token) warning = `Could not check namespace ownership (${r.reason}); the marketplace will check again at publish.`;
  }
  const shape = checkPackageName(name, owned);
  if (!shape.ok) return { ok: false, message: shape.message };
  if (owned && !isOwned(shape.scope, owned)) {
    // a super-admin may publish anywhere; the marketplace records it as an override (Phase 3), so say that instead of stopping
    if (tokenIsSuperAdmin(token)) {
      return { ...shape, warning: `You do not own @${shape.scope}. You are signed in as a super-admin, so the marketplace will record this publish as an admin override.` };
    }
    return { ok: false, message: notOwnedMessage(shape.scope, owned) };
  }
  return { ...shape, warning };
}

/** Build-time wrapper: prints the verdict and returns false when the build must stop. */
export async function enforceBuildScope(name: unknown, cwd: string, quiet?: boolean): Promise<boolean> {
  // lazy imports keep this module free of CLI wiring for unit tests
  const { resolveRegistryUrlForPublish } = await import('./package-source-config');
  const { OutputFormatter } = await import('./output-formatter');
  const { Logger } = await import('./logger');
  let registryUrl: string | undefined;
  try { registryUrl = resolveRegistryUrlForPublish({ cwd }); } catch { registryUrl = undefined; }
  const verdict = await checkManifestScope(name, { registryUrl });
  if (!verdict.ok) {
    OutputFormatter.error(verdict.message);
    process.exitCode = 1;
    return false;
  }
  if (verdict.warning && !quiet) Logger.warn(verdict.warning);
  return true;
}

