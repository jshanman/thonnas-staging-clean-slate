import { SecretProviderRegistry } from '../resolution/secret-provider-registry';
import { resolveProjectRoot } from '../utils/fs-helpers';
import {
  ambiguousMessage,
  loadSecretTargets,
  requestFor,
  selectTargets,
  unknownKeyMessage,
} from './secret-targets';

// @intent `thonnas config get-secret [key]`: report whether a secret is set and which provider holds it, never the value (AC-5.5)

export interface GetSecretContext {
  projectRoot?: string;
  key?: string;
  env?: string;
  component?: string;
  module?: string;
  registry?: SecretProviderRegistry;
}

export interface GetSecretEntry {
  name: string;
  scope: string;
  set: boolean;
  provider?: string;
}

export interface GetSecretResult {
  schemaVersion: 1;
  env: string;
  results: GetSecretEntry[];
  allSet: boolean;
}

export async function handleGetSecret(ctx: GetSecretContext): Promise<GetSecretResult> {
  const projectRoot = await resolveProjectRoot(ctx.projectRoot ?? process.cwd());
  const env = ctx.env ?? 'development';
  const all = await loadSecretTargets(projectRoot, env);
  const filter = { key: ctx.key?.trim() || undefined, component: ctx.component, module: ctx.module };
  let targets = selectTargets(all, filter);
  if (filter.key) {
    if (targets.length === 0) throw new Error(unknownKeyMessage(all, filter.key, filter));
    if (targets.length > 1) throw new Error(ambiguousMessage(filter.key, targets));
  } else {
    // Without a key: every secret a person has to provide
    targets = targets.filter((t) => t.userProvided);
  }
  const registry = ctx.registry ?? (await SecretProviderRegistry.create(projectRoot));
  const results: GetSecretEntry[] = [];
  for (const target of targets) {
    const found = await registry.resolveDetailed(requestFor(target, env));
    // The value is dropped here; only the holder is reported
    results.push({ name: target.name, scope: target.scope, set: Boolean(found), provider: found?.providerId });
  }
  // @intent A backend that could not be read must not look like "not set" (Phase 3 L-1)
  const degraded = registry.degradedProviders();
  if (degraded.length > 0) throw new Error(degraded.map((d) => d.hint).join('\n'));
  return { schemaVersion: 1, env, results, allSet: results.every((r) => r.set) };
}

export function formatGetSecret(result: GetSecretResult): string[] {
  if (result.results.length === 0) return [`No user-provided secrets are declared for ${result.env}.`];
  return result.results.map((r) => `${r.set ? '✔' : '✖'} ${r.scope}: ${r.name} ${r.set ? `set (${r.provider})` : 'not set'}`);
}

