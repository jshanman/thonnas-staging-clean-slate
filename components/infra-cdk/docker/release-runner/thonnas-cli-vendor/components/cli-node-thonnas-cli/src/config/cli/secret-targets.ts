import { loadAggregatedMetadata } from '../resolution/aggregate';
import type { SecretResolutionRequest } from '../resolution/secret-provider-registry';
import { needsSetupInput } from '../utils/source-type';

// @intent Declared secrets of the project, as targets the secret commands (set/get/delete/migrate) can address (AC-5.3)

export interface SecretTarget {
  name: string;
  componentKey: string;
  componentAlias?: string;
  componentInstanceKey: string;
  componentDir?: string;
  /** Label shown to the user: component or component/module. */
  scope: string;
  packageDir: string;
  moduleAlias?: string;
  guide?: string;
  verify?: unknown;
  /** True for user-provided / script-or-user-provided entries (generated ones are created by config resolve). */
  userProvided: boolean;
  /** Declared `required: true`. */
  required?: boolean;
  /** Declared `required: false`: nothing breaks when it is unset. */
  optional?: boolean;
  /** Declares a `default`: resolution fills the value in, so nothing is stored and nothing can be missing. */
  hasDefault?: boolean;
}

export interface TargetFilter {
  key?: string;
  component?: string;
  module?: string;
}

// @intent Walk exports and internals the same way `config update` does, de-duplicated per instance, module and name
export async function loadSecretTargets(projectRoot: string, env?: string): Promise<SecretTarget[]> {
  const { aggregated, registry } = await loadAggregatedMetadata(projectRoot);
  const out: SecretTarget[] = [];
  const seen = new Set<string>();
  for (const [instanceKey, aggregate] of aggregated.components.entries()) {
    const meta = registry.getByKey(aggregate.componentKey)[0];
    if (env && meta?.envScopes?.length && !meta.envScopes.includes(env)) continue;
    const label = aggregate.componentAlias ?? aggregate.componentKey;
    const add = (entry: Record<string, any>): void => {
      const id = `${instanceKey}|${entry.moduleAlias ?? ''}|${entry.name}`;
      if (seen.has(id)) return;
      seen.add(id);
      out.push({
        name: entry.name,
        componentKey: aggregate.componentKey,
        componentAlias: aggregate.componentAlias,
        componentInstanceKey: instanceKey,
        componentDir: meta?.directory,
        scope: entry.moduleAlias ? `${label}/${entry.moduleAlias}` : label,
        packageDir: entry.packageDir ?? meta?.directory ?? projectRoot,
        moduleAlias: entry.moduleAlias,
        guide: typeof entry.guide === 'string' ? entry.guide : undefined,
        verify: entry.verify,
        userProvided: needsSetupInput(entry.sourceType),
        required: entry.required === true,
        optional: entry.required === false,
        hasDefault: entry.default !== undefined,
      });
    };
    for (const e of aggregated.secretExports.get(instanceKey)?.values() ?? []) add(e as Record<string, any>);
    for (const e of aggregate.secretInternal ?? []) add(e as Record<string, any>);
  }
  return out;
}

export function selectTargets(all: SecretTarget[], filter: TargetFilter): SecretTarget[] {
  return all.filter(
    (t) =>
      (!filter.key || t.name === filter.key) &&
      (!filter.component || t.componentKey === filter.component) &&
      (!filter.module || t.moduleAlias === filter.module),
  );
}

// @intent Helpful unknown-key error: nearby names first (AC-5.3)
export function suggestNames(all: SecretTarget[], key: string, limit = 5): string[] {
  const names = [...new Set(all.map((t) => t.name))];
  const needle = key.toLowerCase();
  const near = names.filter((n) => n.toLowerCase().includes(needle) || needle.includes(n.toLowerCase()));
  return (near.length ? near : names).slice(0, limit);
}

export function unknownKeyMessage(all: SecretTarget[], key: string, filter: TargetFilter): string {
  const scope = filter.component ? ` for component "${filter.component}"` : '';
  if (all.length === 0) return `No secrets are declared in this project's thonnas-secrets metadata (looked for "${key}").`;
  return `No declared secret named "${key}"${scope}. Declared secrets include: ${suggestNames(all, key).join(', ')}.`;
}

export function ambiguousMessage(key: string, matches: SecretTarget[]): string {
  const where = matches.map((t) => `${t.componentKey}${t.moduleAlias ? ` --module ${t.moduleAlias}` : ''}`);
  return `"${key}" is declared by more than one component (${where.join('; ')}). Pass --component <key> (and --module <alias> when needed).`;
}

export function requestFor(target: SecretTarget, env: string): SecretResolutionRequest {
  return {
    componentKey: target.componentKey,
    componentAlias: target.componentAlias,
    componentInstanceKey: target.componentInstanceKey,
    secretName: target.name,
    env,
    componentDir: target.componentDir,
  };
}

