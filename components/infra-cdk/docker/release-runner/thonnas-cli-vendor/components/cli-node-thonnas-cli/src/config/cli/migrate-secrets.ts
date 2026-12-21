import { SecretProviderRegistry } from '../resolution/secret-provider-registry';
import { OS_KEYCHAIN_PROVIDER_ID } from '../resolution/keychain/provider';
import { resolveProjectRoot } from '../utils/fs-helpers';
import { loadSecretTargets, requestFor, selectTargets } from './secret-targets';

// @intent `thonnas config migrate-secrets`: move plaintext-at-rest secrets (env files, docker secret files) into the OS keychain (AC-6.5)

export interface MigrateSecretsContext {
  projectRoot?: string;
  env?: string;
  component?: string;
  module?: string;
  dryRun?: boolean;
  deleteSource?: boolean;
  yes?: boolean;
  nonInteractive?: boolean;
  registry?: SecretProviderRegistry;
  prompt?: (message: string) => Promise<string>;
  log?: (line: string) => void;
}

export type MigrateStatus = 'would-migrate' | 'migrated' | 'already-in-keychain' | 'conflict' | 'failed';

export interface MigrateItem {
  name: string;
  scope: string;
  from: string[];
  status: MigrateStatus;
  sourceDeleted: boolean;
  /** Sources left in place because their value differs from the verified keychain copy (or is a shared fallback file). */
  keptSources?: string[];
}

export interface MigrateSecretsResult {
  schemaVersion: 1;
  env: string;
  dryRun: boolean;
  items: MigrateItem[];
  counts: Record<MigrateStatus, number>;
  cancelled?: boolean;
}

const emptyCounts = (): Record<MigrateStatus, number> => ({ 'would-migrate': 0, migrated: 0, 'already-in-keychain': 0, conflict: 0, failed: 0 });

export async function handleMigrateSecrets(ctx: MigrateSecretsContext): Promise<MigrateSecretsResult> {
  const projectRoot = await resolveProjectRoot(ctx.projectRoot ?? process.cwd());
  const env = ctx.env ?? 'development';
  const log = ctx.log ?? ((l: string) => console.log(l));
  const registry = ctx.registry ?? (await SecretProviderRegistry.create(projectRoot));
  const dest = OS_KEYCHAIN_PROVIDER_ID;
  // @intent Phase 5: migrate-secrets only fills the OS keychain; with another backend selected nothing is moved and nothing falls back (AC-6.11)
  const selected = registry.selectedBackendFor(env);
  if (selected && selected.id !== OS_KEYCHAIN_PROVIDER_ID) {
    throw new Error(
      `Secrets for "${env}" are served by the selected backend "${selected.id}" (THONNAS_SECRETS_BACKEND), not the OS keychain, so migrate-secrets has nothing to do. Store each secret with \`thonnas config set-secret <name> --env ${env}\`.`,
    );
  }

  if (!registry.hasProvider(dest, env)) {
    throw new Error(
      `Secrets for "${env}" are not stored in the OS keychain (cloud and shared environments use their own backends), so there is nothing to migrate here. ${registry.providerHint(dest, env) ?? ''}`.trim(),
    );
  }
  if (!(await registry.providerAvailable(dest))) {
    throw new Error(`The OS keychain is not available, so secrets cannot be migrated. ${registry.providerHint(dest, env) ?? ''}`.trim());
  }

  const targets = selectTargets(await loadSecretTargets(projectRoot, env), { component: ctx.component, module: ctx.module });
  const result: MigrateSecretsResult = { schemaVersion: 1, env, dryRun: Boolean(ctx.dryRun), items: [], counts: emptyCounts() };

  // Pass 1: plan (names and providers only, never values)
  const plan: Array<{ item: MigrateItem; target: (typeof targets)[number]; sources: string[]; inKeychain: boolean }> = [];
  for (const target of targets) {
    const holders = await registry.holders(requestFor(target, env));
    const sources = holders.filter((h) => h.insecureAtRest).map((h) => h.id);
    if (sources.length === 0) continue;
    const inKeychain = holders.some((h) => h.id === dest);
    plan.push({
      item: { name: target.name, scope: target.scope, from: sources, status: inKeychain ? 'already-in-keychain' : 'would-migrate', sourceDeleted: false },
      target,
      sources,
      inKeychain,
    });
  }

  const pending = plan.filter((p) => !p.inKeychain).length;
  const needsAction = pending > 0 || (ctx.deleteSource && plan.length > 0);
  if (!ctx.dryRun && needsAction && !ctx.yes) {
    if (ctx.nonInteractive || !ctx.prompt) throw new Error('Refusing to migrate without confirmation. Re-run with --yes (or --dry-run to preview).');
    const verb = ctx.deleteSource ? 'Move' : 'Copy';
    const answer = (await ctx.prompt(`${verb} ${plan.length} secret(s) for "${env}" into the OS keychain${ctx.deleteSource ? ' and delete the plaintext source' : ''}? [y/N] `)).trim().toLowerCase();
    if (answer !== 'y' && answer !== 'yes') {
      result.cancelled = true;
      for (const p of plan) {
        result.items.push(p.item);
        result.counts[p.item.status] += 1;
      }
      log('Cancelled; nothing was changed.');
      return result;
    }
  }

  // Pass 2: act (copy, read back, only then optionally delete the source)
  for (const p of plan) {
    const request = requestFor(p.target, env);
    if (!ctx.dryRun) {
      try {
        const source = await registry.resolveFrom(p.sources[0], request);
        if (source === undefined) throw new Error('source unreadable');
        if (p.inKeychain) {
          const existing = await registry.resolveFrom(dest, request);
          if (existing !== source) {
            p.item.status = 'conflict'; // different values: keep both, let the user decide
          }
        } else {
          await registry.storeIn(dest, { ...request, value: source });
          const back = await registry.resolveFrom(dest, request);
          p.item.status = back === source ? 'migrated' : 'failed';
        }
        if (ctx.deleteSource && (p.item.status === 'migrated' || p.item.status === 'already-in-keychain')) {
          // @intent Review fix: delete only sources whose value equals the verified copy; a differing second source is kept, and
          // shared fallback files (used by other environments) are never removed
          const kept: string[] = [];
          for (const id of p.sources) {
            const value = await registry.resolveFrom(id, request);
            if (value === source) await registry.deleteFrom(id, { ...request, keepSharedFallback: true });
            else if (value !== undefined) kept.push(id);
          }
          p.item.sourceDeleted = kept.length < p.sources.length;
          if (kept.length) p.item.keptSources = kept;
        }
      } catch {
        p.item.status = 'failed';
      }
    }
    result.items.push(p.item);
    result.counts[p.item.status] += 1;
  }

  if (result.items.length === 0) {
    log(`No plaintext secrets found for "${env}"; nothing to migrate.`);
    return result;
  }
  for (const i of result.items) {
    log(`${i.status.padEnd(20)} ${i.scope}: ${i.name} (from ${i.from.join(', ')})${i.sourceDeleted ? ' - source deleted' : ''}${i.keptSources?.length ? ` - kept (different value): ${i.keptSources.join(', ')}` : ''}`);
  }
  if (ctx.deleteSource && !ctx.dryRun) {
    if (await registry.keepsSecretsOutOfFiles(env)) {
      log(`Note: \`thonnas config resolve\` no longer writes secrets into .env.${env}; \`thonnas start\` injects them from the keychain.`);
    } else {
      log(`Note: THONNAS_PLAINTEXT_SECRET_FILES=1 is set, so \`thonnas config resolve\` keeps writing secrets into .env.${env} (gitignored).`);
    }
  }
  return result;
}

