// @usecase Namespace@1.0.0
// @intent One place for package scope rules in the CLI: name shape, no default scope, ownership message. Mirrors the marketplace API's scope-name.ts (same case table in both repos).

export const SCOPE_MAX_LENGTH = 214;
const SCOPE_SHAPE = /^[a-z0-9][a-z0-9._-]*$/;

export type ScopeCheck =
  | { ok: true; scope: string }
  | { ok: false; code: 'namespace_invalid'; message: string };

/** trim, strip one leading `@`, lowercase. Never throws; a non-string becomes ''. */
export function canonicalScope(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const t = raw.trim();
  return (t.startsWith('@') ? t.slice(1) : t).toLowerCase();
}

/** Shape rules only (npm scope rules). The API also refuses reserved names to claimants; the CLI leaves that to the server. */
export function validateScopeShape(raw: unknown): ScopeCheck {
  if (typeof raw !== 'string') return { ok: false, code: 'namespace_invalid', message: 'The namespace must be text.' };
  const scope = canonicalScope(raw);
  if (scope.length === 0) return { ok: false, code: 'namespace_invalid', message: 'The namespace is empty.' };
  if (scope.length > SCOPE_MAX_LENGTH) return { ok: false, code: 'namespace_invalid', message: `The namespace is longer than ${SCOPE_MAX_LENGTH} characters.` };
  if (/\s/.test(scope)) return { ok: false, code: 'namespace_invalid', message: 'The namespace must not contain whitespace.' };
  if (scope.includes('/') || scope.includes('@')) return { ok: false, code: 'namespace_invalid', message: 'The namespace must not contain "/" or "@" (only one leading "@" is allowed and it is not part of the name).' };
  if (!/^[a-z0-9]/.test(scope)) return { ok: false, code: 'namespace_invalid', message: 'The namespace must start with a letter or a digit.' };
  if (!SCOPE_SHAPE.test(scope)) return { ok: false, code: 'namespace_invalid', message: 'The namespace may only use lowercase letters, digits, "-", "_" and ".".' };
  return { ok: true, scope };
}

export interface ParsedPackageName {
  scope: string;
  name: string;
}

export type NameCheck =
  | { ok: true; scope: string; name: string; fullName: string }
  | { ok: false; message: string };

function scopeHint(owned?: readonly string[]): string {
  if (owned && owned.length > 0) {
    const list = owned.map(s => `@${s}`).join(', ');
    return ` You own: ${list}. Rename the package to @${owned[0]}/<name>.`;
  }
  return ' Use a name like @<your-namespace>/<name>; request a namespace first if you own none (Profile, Namespaces).';
}

/**
 * Validate a package name read from a manifest or sidecar. There is no default scope:
 * an unscoped name is an error that says which scope to use (AC-4.1, AC-4.6).
 */
export function checkPackageName(raw: unknown, owned?: readonly string[]): NameCheck {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { ok: false, message: `The package name is missing.${scopeHint(owned)}` };
  }
  const value = raw.trim();
  const m = value.match(/^@([^/]+)\/([^/]+)$/);
  if (!m) {
    return { ok: false, message: `The package name "${value}" has no valid @scope/name shape.${scopeHint(owned)}` };
  }
  const shape = validateScopeShape(m[1]);
  if (!shape.ok) return { ok: false, message: `The scope of "${value}" is not valid: ${shape.message}` };
  const bare = m[2];
  if (bare === '.' || bare === '..') return { ok: false, message: `The package name "${value}" is not valid.` };
  if (m[1] !== shape.scope) {
    return { ok: false, message: `The scope of "${value}" must be lowercase: use @${shape.scope}/${bare}.` };
  }
  return { ok: true, scope: shape.scope, name: bare, fullName: `@${shape.scope}/${bare}` };
}

/** Ownership message for a scope that the signed-in account does not own (AC-4.2). */
export function notOwnedMessage(scope: string, owned: readonly string[]): string {
  const have = owned.length > 0 ? `You own: ${owned.map(s => `@${s}`).join(', ')}.` : 'You do not own any namespace yet.';
  return (
    `You do not own the namespace @${scope}, so the marketplace will refuse this package. ${have} ` +
    `Request @${scope} as a developer (Profile, Namespaces) and wait for an admin decision, or rename the package to a namespace you own.`
  );
}

export function isOwned(scope: string, owned: readonly string[]): boolean {
  const s = canonicalScope(scope);
  return owned.some(o => canonicalScope(o) === s);
}

