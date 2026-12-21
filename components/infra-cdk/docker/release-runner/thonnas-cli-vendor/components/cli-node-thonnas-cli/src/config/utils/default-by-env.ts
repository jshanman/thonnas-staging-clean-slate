// @intent Resolve env-scoped default: defaultByEnv[env] → defaultByEnv["default"] → default

/** Entry with optional default and defaultByEnv (exports, internal) */
interface EntryWithDefaultByEnv<T = unknown> {
  default?: T;
  defaultByEnv?: Record<string, T>;
}

/**
 * Get effective default for the current env.
 * Resolution order: defaultByEnv[env] → defaultByEnv["default"] → default.
 */
export function getEffectiveDefault<T>(
  entry: EntryWithDefaultByEnv<T> | undefined | null,
  env: string,
): T | undefined {
  if (!entry) return undefined;
  const byEnv = entry.defaultByEnv;
  if (byEnv && typeof byEnv === 'object') {
    if (env in byEnv) return byEnv[env] as T;
    if ('default' in byEnv) return byEnv['default'] as T;
  }
  return entry.default as T | undefined;
}

