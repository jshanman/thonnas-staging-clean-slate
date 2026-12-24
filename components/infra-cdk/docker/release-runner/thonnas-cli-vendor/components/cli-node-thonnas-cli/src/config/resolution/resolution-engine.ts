import fs from 'node:fs/promises';
import path from 'node:path';
import { ComponentRegistry } from '../discovery/component-registry';
import { loadConfigMetadata, loadSecretsMetadata } from '../discovery/metadata-loader';
import { ProviderResolver } from './provider-resolver';
import { readStrategyMapping } from '../../lib/strategy-mapping';
import { GeneratorRegistry } from './generator-registry';
import { SecretProviderRegistry } from './secret-provider-registry';
import { GeneratedConfigStore } from './generated-config-store';
import { aggregateComponentMetadata, ROOT_ALIAS, type AggregatedMetadata } from './aggregate';
import { pathExists, resolveProjectRoot } from '../utils/fs-helpers';
import { assertValidDeploySlug } from '../../lib/validate-deploy-slug';
import { getComponentFileBasename } from '../utils/component-instance';
import { runInfraDerivations, InfraDerivationResult } from './infra-derivation-runner';
import { loadProjectConfig, saveProjectConfig, getProjectConfigValue } from '../utils/project-config';
import { getEffectiveDefault } from '../utils/default-by-env';
import type { ConfigExportEntry, RegenerateOptions, ThonnasSecretExport } from '../types';
import type { ConfigImportWithContext } from './aggregate';
import { isGeneratedSourceType, needsSetupInput, sourceTypeKind } from '../utils/source-type';
import { warnMissingEventPublishers } from '../lib/events-claims';
import { recordResolvedDeploySlug } from './resolved-deploy-slug';

export interface ResolveOptions {
  rootDir?: string;
  environments?: string[];
  outputDir?: string;
  /** Explicit infra component key to use for derivations (otherwise all infra components run) */
  infraKey?: string;
  /** Skip running infra derivations (use existing generated files) */
  skipInfraDerivations?: boolean;
  /** Regenerate options for generated config values (from --regenerate flag) */
  regenerate?: RegenerateOptions;
  /** If true, show what would be regenerated without making changes */
  dryRun?: boolean;
  /** When true (default), fail on unresolved providers; when false, warn and skip */
  strict?: boolean;
  /**
   * Git ref (branch/tag) for deploy context. Precedence over THONNAS_GIT_TAG env when set.
   * Passed to generator scripts and infra derivations as THONNAS_GIT_TAG.
   * When set (non-undefined), generated config is not read from or written to project/config.json.
   */
  gitTag?: string;
  /**
   * URL-safe deploy namespace (hosts, buckets, DBs). Precedence over THONNAS_DEPLOY_SLUG env when set.
   * Passed to generator scripts and infra derivations as THONNAS_DEPLOY_SLUG.
   * When set (non-undefined), generated config is not read from or written to project/config.json.
   */
  deploySlug?: string;
  /**
   * When true, skip project/config.json read/write for generated config. Used when the CLI passed
   * `--git-tag` / `--deploy-slug` with no value (optional args become undefined after normalize).
   */
  bypassGeneratedConfigCache?: boolean;
  /** Phase 4: receives every secret env line the writer produces (also the ones omitted from files). Values are never logged. */
  collectSecretEnv?: SecretEnvEntry[];
  /** Phase 4: false skips writing .env.<env> files and the secrets marker (default true). */
  writeFiles?: boolean;
  /** Phase 4: caller-supplied secret registry (lets `config get --secrets` inspect degraded backends afterwards). */
  secretRegistry?: SecretProviderRegistry;
  /**
   * Phase 5: when false, secrets are always read (and generated) even if the selected backend's services are not up yet.
   * Default true: such an env is resolved in deferred mode (secrets omitted from files, marker says `deferred`, reads happen at start).
   */
  deferSecrets?: boolean;
}

/** One secret-derived environment variable of a component instance (name as the container sees it). */
export interface SecretEnvEntry {
  instanceKey: string;
  componentKey: string;
  name: string;
  value: string;
}

/** Per-env decision of whether generated env files omit secret lines. */
export interface SecretOutputPolicy {
  omit: Map<string, boolean>;
  /** Phase 5: envs whose secrets were not read because the selected backend starts later. */
  deferred?: Set<string>;
  sink?: SecretEnvEntry[];
  writeFiles: boolean;
  projectRoot: string;
}

/** @intent Read root_domain from repo thonnas-package.json for infra derivation (hostname resolution) */
async function readRootDomainFromRepo(rootDir: string): Promise<string> {
  try {
    const pkgPath = path.join(rootDir, 'thonnas-package.json');
    const raw = await fs.readFile(pkgPath, 'utf8');
    const pkg = JSON.parse(raw) as { thonnas?: { root_domain?: string } };
    const domain = pkg?.thonnas?.root_domain;
    return typeof domain === 'string' && domain.trim().length > 0 ? domain.trim() : '';
  } catch {
    return '';
  }
}

/** @intent Preferences provider: read from project/preferences/{key}.json. Key = module alias | component key (thonnas-cli for cli-node-thonnas-cli) | thonnas. */
async function getPreferencesConfigValue(
  importName: string,
  preferencesKey: string,
  rootDir: string,
): Promise<string | undefined> {
  const prefsPath = path.join(rootDir, 'project', 'preferences', `${preferencesKey}.json`);
  try {
    const raw = await fs.readFile(prefsPath, 'utf8');
    const data = JSON.parse(raw) as Record<string, unknown>;
    const value = data[importName];
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'object') {
      return JSON.stringify(value);
    }
    return String(value);
  } catch {
    return undefined;
  }
}

/** @intent Derive preferences file key from component/module context. */
function getPreferencesKey(
  componentKey: string,
  moduleAlias?: string,
): string {
  if (moduleAlias) return moduleAlias;
  if (componentKey === 'cli-node-thonnas-cli') return 'thonnas-cli';
  return componentKey;
}

/** @intent Built-in values for provider "config-thonnas" (vars previously exported by the config-thonnas component, now inlined in CLI). */
async function getBuiltinConfigValue(
  exportName: string,
  env: string,
  projectConfig: Awaited<ReturnType<typeof loadProjectConfig>>,
  rootDir: string,
): Promise<string | undefined> {
  switch (exportName) {
    case 'THONNAS_ENV':
      return env;
    case 'ENV_ORDER':
      return JSON.stringify(['development', 'beta', 'production']);
    case 'THONNAS_PROJECT_NAME': {
      const fromConfig = getProjectConfigValue(projectConfig, 'default', exportName)
        ?? getProjectConfigValue(projectConfig, env, exportName);
      if (fromConfig) return fromConfig;
      try {
        const pkgPath = path.join(rootDir, 'thonnas-package.json');
        const raw = await fs.readFile(pkgPath, 'utf8');
        const pkg = JSON.parse(raw) as { name?: string };
        return typeof pkg?.name === 'string' ? pkg.name : undefined;
      } catch {
        return undefined;
      }
    }
    case 'THONNAS_INSTALL_URL': {
      const envOverride = process.env.THONNAS_INSTALL_URL;
      if (envOverride && envOverride.trim() !== '') return envOverride.trim();
      try {
        const configPath = path.join(rootDir, 'thonnas-config.json');
        if (!(await pathExists(configPath))) return 'https://thonnas.parfiamlabs.com/install-beta';
        const raw = await fs.readFile(configPath, 'utf8');
        const data = JSON.parse(raw) as { config?: Record<string, { install_url?: string }> };
        const config = data?.config;
        if (!config || typeof config !== 'object') return 'https://thonnas.parfiamlabs.com/install-beta';
        const envBlock = config[env] ?? config.default;
        const url = envBlock?.install_url;
        return typeof url === 'string' && url.trim() !== '' ? url.trim() : 'https://thonnas.parfiamlabs.com/install-beta';
      } catch {
        return 'https://thonnas.parfiamlabs.com/install-beta';
      }
    }
    default:
      return undefined;
  }
}

export interface ResolvedImport {
  name: string;
  provider: string;
  value?: string;
  secret: boolean;
  path?: string;
  /** Additional env var names to clone this value to (for library-expected env vars) */
  cloneTo?: string[];
}

export interface ResolvedInternal {
  name: string;
  value?: string;
  secret: boolean;
  /** If set, clone value from another resolved env var instead of using a static value */
  cloneFrom?: string;
  /** Additional env var name(s) to write this value to WITHOUT SECRET__ prefix (for library-expected names) */
  cloneTo?: string[];
  /** When 'user-provided', resolve preserves existing .env value when this entry has no default */
  sourceType?: import('../utils/source-type').SourceTypeKind;
}

export interface ResolvedExport {
  name: string;
  value: string;
  secret: boolean;
}

export interface ComponentResolution {
  componentKey: string;
  componentAlias?: string;
  componentInstanceKey: string;
  imports: ResolvedImport[];
  internal: ResolvedInternal[];
  /** Exports that this component provides (resolved values written to its own .env file) */
  exports: ResolvedExport[];
}

export interface EnvironmentResolution {
  env: string;
  components: ComponentResolution[];
  /** Internal: Exports resolved during import processing, used for writing to exporter's .env files */
  resolvedExportsByProvider?: Map<string, Map<string, ResolvedExport>>;
}

export interface DryRunPreview {
  componentKey: string;
  exportName: string;
  generatorType: string;
}

export interface SecretsWrittenSummary {
  env: string;
  providerId: string;
  count: number;
}

export interface ResolutionResult {
  environments: EnvironmentResolution[];
  outputDir: string;
  /** If dry-run mode, contains preview of what would be regenerated */
  dryRunPreview?: DryRunPreview[];
  /** When strict is false, number of imports skipped due to unresolved providers */
  skippedImports?: number;
  /** Per-env summary of which secrets manager was used and how many secrets were written */
  secretsSummary?: SecretsWrittenSummary[];
  /** Soft-warns when a subscription has no installed publisher */
  eventWarnings?: string[];
}

// @intent Main entry point: load metadata, resolve providers/generators, and emit env/snapshot files.
// When invoked by the CLI, rootDir is always set from context.projectRoot; default is cwd for scripts/tests.
export const resolveProject = async (options: ResolveOptions = {}): Promise<ResolutionResult> => {
  const rawRoot = options.rootDir ? path.resolve(options.rootDir) : process.cwd();
  const rootDir = await resolveProjectRoot(rawRoot);
  const environments = options.environments ?? ['development'];
  const outputDir =
    options.outputDir ?? path.join(rootDir, 'project', 'generated', 'config');

  // @intent Compute rootDomain, git tag, deploy slug early (CLI flags override env for same resolve run)
  const rootDomain =
    process.env.THONNAS_ROOT_DOMAIN?.trim() ||
    (await readRootDomainFromRepo(rootDir));
  // @intent Root domain is a single committed project fact (thonnas-package.json's
  // thonnas.root_domain), not a per-command flag -- config resolve has no other way to know
  // which hosted zone this project owns. Fail loud here, before any derivation runs that would
  // otherwise silently bake a wrong/empty domain into generated hostnames; development has no
  // real DNS to manage, so it only gets a warning.
  const nonDevEnvs = environments.filter((env) => env.trim().toLowerCase() !== 'development');
  if (!rootDomain && nonDevEnvs.length > 0) {
    throw new Error(
      `Root domain is not set. Non-development environments (${nonDevEnvs.join(', ')}) require ` +
        '"thonnas.root_domain" in the project\'s thonnas-package.json (under the "thonnas" key), e.g.:\n' +
        '  { "thonnas": { "root_domain": "example.com" } }\n' +
        'or a THONNAS_ROOT_DOMAIN environment variable override. Set it and re-run "thonnas config resolve".',
    );
  }
  if (!rootDomain && environments.some((env) => env.trim().toLowerCase() === 'development')) {
    console.warn(
      '[thonnas-config] No root domain configured ("thonnas.root_domain" in thonnas-package.json, or ' +
        'THONNAS_ROOT_DOMAIN). Fine for development, but "thonnas config resolve"/"thonnas infra apply" will ' +
        'fail for staging/production until it is set.',
    );
  }
  const resolvedGitTag =
    options.gitTag !== undefined
      ? String(options.gitTag).trim() || undefined
      : process.env.THONNAS_GIT_TAG?.trim() || undefined;
  const resolvedDeploySlug =
    options.deploySlug !== undefined
      ? String(options.deploySlug).trim() || undefined
      : process.env.THONNAS_DEPLOY_SLUG?.trim() || undefined;

  if (resolvedDeploySlug) {
    assertValidDeploySlug(resolvedDeploySlug);
  }

  // @intent Deploy overrides change generator output; project/config.json cache is keyed only by env
  const bypassGeneratedConfigCache =
    options.bypassGeneratedConfigCache === true ||
    options.gitTag !== undefined ||
    options.deploySlug !== undefined;

  // PHASE 1: Run infra derivations to generate thonnas-config.generated.json exports (with env/rootDomain so derivations get correct hostnames)
  if (!options.skipInfraDerivations && !options.dryRun) {
    const resolveEnv = environments[0];
    await runInfraDerivations({
      rootDir,
      environments,
      infraKey: options.infraKey,
      resolveEnv,
      rootDomain: rootDomain || undefined,
      gitTag: resolvedGitTag,
      deploySlug: resolvedDeploySlug,
    });
  }

  // PHASE 2: Load metadata (now includes freshly generated infra exports)
  const registry = await ComponentRegistry.load(rootDir);
  const eventWarnings = await warnMissingEventPublishers(rootDir);
  for (const warning of eventWarnings) {
    console.warn(`[thonnas-events] ${warning}`);
  }
  const configMetadata = await loadConfigMetadata(registry, rootDir);
  const secretsMetadata = await loadSecretsMetadata(registry, rootDir);

  // Initialize helpers responsible for resolving providers and secrets.
  // @intent FEAT-011: pre-load once (async) so ProviderResolver's resolution methods stay synchronous.
  const strategyMapping = await readStrategyMapping(rootDir);
  const providerResolver = new ProviderResolver(registry, strategyMapping);
  const secretProviderRegistry = options.secretRegistry ?? (await SecretProviderRegistry.create(rootDir));
  // @intent Phase 5 deferred resolve: a selected backend that runs in containers is not up before `thonnas start`. Do not read, generate or
  // store anything for that env now (reads return a placeholder that is never written because secrets are omitted from files); the start
  // helper brings the backend up and `config get --secrets` does the real work.
  const deferredEnvs = new Set<string>();
  if (options.deferSecrets !== false) {
    for (const envName of options.environments ?? ['development']) {
      if (!secretProviderRegistry.selectedBackendFor(envName)) continue;
      const info = await secretProviderRegistry.backendInfo(envName);
      if (info.selected && info.prerequisites && !info.ready && (await secretProviderRegistry.keepsSecretsOutOfFiles(envName))) {
        secretProviderRegistry.deferSecretReads(envName, true);
        deferredEnvs.add(envName);
        console.warn(`[thonnas] Secrets for "${envName}" live in "${info.id}", which is not running yet; they are resolved when you run \`thonnas start\`.`);
      }
    }
  }

  const aggregated = aggregateComponentMetadata(configMetadata, secretsMetadata);

  const allDryRunPreview: DryRunPreview[] = [];
  const projectConfig = await loadProjectConfig(rootDir);

  const envResolutions: EnvironmentResolution[] = [];
  const configTrees = aggregated.configTrees;
  const secretTrees = aggregated.secretTrees;
  const strict = options.strict !== false;
  let skippedImports = 0;
  /** Per-env: which secrets provider was used and how many secrets were written (for CLI log). */
  const secretsWritten: Record<string, { providerId: string; count: number }> = {};
  for (const env of environments) {
    const generatedStore = new GeneratedConfigStore(
      projectConfig,
      env,
      options.regenerate ?? { filterGroups: [] },
      bypassGeneratedConfigCache,
    );

    // In dry-run mode, collect preview and skip actual resolution
    if (options.dryRun) {
      const preview = generatedStore.getRegeneratePreview(aggregated);
      allDryRunPreview.push(...preview);
      continue;
    }

    const generatorRegistry = new GeneratorRegistry(generatedStore);

    const components: ComponentResolution[] = [];
    // @intent Track resolved exports per provider so we can write them to the provider's .env file
    // This ensures exported values are available in the exporter's .env, not just the importer's
    const resolvedExportsByProvider = new Map<string, Map<string, ResolvedExport>>();
    // Iterate over every installed component instance to resolve its imports.
    for (const [componentInstanceKey, metadata] of aggregated.components.entries()) {
      const { componentKey, componentAlias } = metadata;
      const imports: ResolvedImport[] = [];
      // Resolve all config imports first (non-secret values).
      for (const importEntry of metadata.configImports) {
        // @intent Resolve ordered provider candidates (supports infra priority + env scope). Use non-strict when import is optional or resolveFromEnv so missing provider returns [] instead of throwing.
        const providerStrict = strict && importEntry.required !== false && !importEntry.resolveFromEnv;
        const providerCandidates = providerResolver.resolveCandidates(
          importEntry.provider,
          componentKey,
          componentAlias,
          env,
          { strict: providerStrict },
          importEntry.name, // FEAT-011: purpose for a strategy-typed provider, if this import is one
        );
        const allowDefaultFallback = providerCandidates.length === 1 || env === 'development';
        let selectedProvider: string | undefined;
        let resolvedValue: string | undefined;
        for (const providerInstanceKey of providerCandidates) {
          if (providerInstanceKey === 'config-thonnas') {
            const builtin = await getBuiltinConfigValue(importEntry.name, env, projectConfig, rootDir);
            if (builtin !== undefined) {
              selectedProvider = 'config-thonnas';
              resolvedValue = builtin;
              break;
            }
            continue;
          }
          if (providerInstanceKey === 'preferences') {
            const ctxImport = importEntry as ConfigImportWithContext;
            const prefsKey = getPreferencesKey(componentKey, ctxImport._moduleAlias);
            const prefsValue = await getPreferencesConfigValue(importEntry.name, prefsKey, rootDir);
            if (prefsValue !== undefined) {
              selectedProvider = 'preferences';
              resolvedValue = prefsValue;
              break;
            }
            continue;
          }
          const exportEntry = aggregated.configExports
            .get(providerInstanceKey)
            ?.get(importEntry.name);
          if (!exportEntry) {
            continue;
          }
          const exportFormat = exportEntry.format ?? 'string';
          const selfImportPath = exportEntry.selfImportPath;

          // @intent Handle generated config values via generator registry (supports custom scripts)
          // GeneratedConfigStore (project/config.json) handles caching unless deploy overrides bypass it
          if (isGeneratedSourceType(exportEntry.sourceType) && exportEntry.generator) {
            const cacheKey = `${env}:${providerInstanceKey}:${importEntry.name}`;
            const providerComponentKey = providerInstanceKey.split('::')[0];
            const providerEntry = registry.getByKey(providerComponentKey)[0];
            try {
              selectedProvider = providerInstanceKey;
              resolvedValue = generatorRegistry.generate(
                exportEntry.generator,
                cacheKey,
                {
                  componentDir: providerEntry?.directory,
                  env,
                  exportName: importEntry.name,
                  componentKey: providerComponentKey,
                  projectRoot: rootDir,
                  rootDomain: rootDomain || undefined,
                  infraGitTag: resolvedGitTag,
                  deploySlug: resolvedDeploySlug,
                },
                { isSecret: false },
              );
              break;
            } catch (genErr) {
              if (strict) throw genErr;
              console.warn(`[config-thonnas] ${(genErr as Error).message} Skipping.`);
              skippedImports += 1;
              selectedProvider = undefined;
              resolvedValue = undefined;
              break;
            }
          }
          // @intent When export has provider: "infra", chain to infra components for the value
          let candidateRaw: unknown;
          if (exportEntry.provider === 'infra') {
            // Look for this export in infra components
            const infraCandidates = providerResolver.resolveCandidates(
              { type: 'infra' },
              componentKey,
              componentAlias,
              env,
              { strict },
            );
            for (const infraKey of infraCandidates) {
              const infraExport = aggregated.configExports.get(infraKey)?.get(importEntry.name);
              const infraDefault = getEffectiveDefault(infraExport, env);
              if (infraDefault !== undefined && infraDefault !== null && String(infraDefault).trim() !== '') {
                candidateRaw = infraDefault;
                break;
              }
              const infraTree = configTrees.get(infraKey)?.get(infraExport?.moduleAlias ?? ROOT_ALIAS);
              // Prefer path from infra's export; fall back to declaring component's selfImportPath when infra doesn't declare this export name
              const pathToRead = infraExport?.selfImportPath ?? selfImportPath;
              const infraValue = readEnvScopedValue(infraTree, env, pathToRead, infraExport?.moduleAlias ?? exportEntry.moduleAlias, {
                allowDefaultFallback,
                allowObjects: exportFormat === 'json',
                componentKey: infraExport?.componentKey,
              });
              const infraStr = infraValue !== undefined && infraValue !== null ? stringifyConfigValue(infraValue, exportFormat, exportEntry.name) : undefined;
              // @intent Treat empty string as missing so we try next infra candidate (e.g. infra-docker when infra-cdk has blank)
              if (infraStr !== undefined && infraStr !== '') {
                candidateRaw = infraValue;
                break;
              }
            }
          } else {
            const configTree = configTrees
              .get(providerInstanceKey)
              ?.get(exportEntry.moduleAlias ?? ROOT_ALIAS);
            candidateRaw = readEnvScopedValue(configTree, env, selfImportPath, exportEntry.moduleAlias, {
              allowDefaultFallback,
              allowObjects: exportFormat === 'json',
            });
          }
          
          const fallbackValue = getEffectiveDefault(exportEntry, env);
          candidateRaw = candidateRaw ?? (fallbackValue !== undefined && fallbackValue !== null ? fallbackValue : undefined);
          const candidateValue = stringifyConfigValue(candidateRaw, exportFormat, exportEntry.name);
          if (candidateValue === undefined) {
            continue;
          }
          selectedProvider = providerInstanceKey;
          resolvedValue = candidateValue;
          break;
        }
        // @intent When no provider supplied: try resolveFromEnv, then optional default, then fail or skip
        if (!selectedProvider || resolvedValue === undefined) {
          const envVal =
            importEntry.resolveFromEnv && process.env[importEntry.name] !== undefined && process.env[importEntry.name] !== ''
              ? process.env[importEntry.name]!
              : undefined;
          if (envVal !== undefined) {
            selectedProvider = 'env';
            resolvedValue = envVal;
          } else if (importEntry.required === false) {
            selectedProvider = 'default';
            resolvedValue =
              importEntry.default !== undefined && importEntry.default !== null
                ? typeof importEntry.default === 'string'
                  ? importEntry.default
                  : String(importEntry.default)
                : '';
          }
          if (!selectedProvider || resolvedValue === undefined) {
            const msg = `No provider supplied config "${importEntry.name}" for "${componentKey}" in environment "${env}". Checked candidates: ${providerCandidates.join(', ')}.`;
            if (strict) {
              throw new Error(msg);
            }
            console.warn(`[config-thonnas] ${msg} Skipping.`);
            skippedImports += 1;
            continue;
          }
        }
        imports.push({
          name: importEntry.name,
          provider: selectedProvider,
          value: resolvedValue,
          secret: false,
          path: importEntry.path,
          cloneTo: normalizeCloneTo(importEntry.cloneTo),
        });
        // @intent Record this export for the provider so it can be written to the provider's .env file (skip for env/default)
        const providerKey = selectedProvider.split('::')[0];
        if (providerKey !== 'env' && providerKey !== 'default') {
          if (!resolvedExportsByProvider.has(providerKey)) {
            resolvedExportsByProvider.set(providerKey, new Map());
          }
          resolvedExportsByProvider.get(providerKey)!.set(importEntry.name, {
            name: importEntry.name,
            value: resolvedValue,
            secret: false,
          });
        }
      }
      // Resolve secret imports, pulling from secret providers or generators as needed.
      for (const importEntry of metadata.secretImports) {
        // @intent An optional secret import (required: false) never blocks: no provider, or a provider without a value, skips it (FEAT-001 P5a)
        const secretImportStrict = strict && importEntry.required !== false;
        // @intent Get all provider candidates (e.g. type "web") and try each until one exports the requested secret
        const providerCandidates = providerResolver.resolveCandidates(
          importEntry.provider,
          componentKey,
          componentAlias,
          env,
          { strict: secretImportStrict },
        );
        let providerInstanceKey: string | undefined;
        let exportEntry: ThonnasSecretExport | undefined;
        for (const candidate of providerCandidates) {
          const entry = aggregated.secretExports.get(candidate)?.get(importEntry.name);
          if (entry) {
            providerInstanceKey = candidate;
            exportEntry = entry;
            break;
          }
        }
        if (!providerInstanceKey || !exportEntry) {
          const msg = `No provider supplied secret "${importEntry.name}" for "${componentKey}". Checked candidates: ${providerCandidates.join(', ')}.`;
          if (secretImportStrict) {
            throw new Error(msg);
          }
          if (importEntry.required !== false) console.warn(`[config-thonnas] ${msg} Skipping.`);
          skippedImports += 1;
          continue;
        }
        const cacheKey = `${env}:${providerInstanceKey}:${importEntry.name}`;
        const resolvedPath = importEntry.path ?? exportEntry?.selfImportPath;
        const providerAggregate = aggregated.components.get(providerInstanceKey);
        let value: string | undefined;
        if (exportEntry && isGeneratedSourceType(exportEntry.sourceType) && exportEntry.generator) {
          // Get provider's component directory for script-based generators
          const providerComponentKey = providerInstanceKey.split('::')[0];
          const providerEntry = registry.getByKey(providerComponentKey)[0];
          // @intent Check secret providers first (preserves existing secrets from .env files)
          // Only generate if no existing value found
          value = await secretProviderRegistry.resolve({
            componentKey: providerAggregate?.componentKey ?? providerInstanceKey,
            componentAlias: providerAggregate?.componentAlias,
            componentInstanceKey: providerInstanceKey,
            secretName: importEntry.name,
            env,
            componentDir: providerEntry?.directory,
          });
          if (!value) {
            // @intent A backend that could not be read (locked keychain) is not 'missing': never generate and store over it
            secretProviderRegistry.assertNotDegraded(env);
            try {
              value = generatorRegistry.generate(
                exportEntry.generator,
                cacheKey,
                {
                  componentDir: providerEntry?.directory,
                  env,
                  exportName: importEntry.name,
                  componentKey: providerComponentKey,
                  projectRoot: rootDir,
                  rootDomain: rootDomain || undefined,
                  infraGitTag: resolvedGitTag,
                  deploySlug: resolvedDeploySlug,
                },
                { isSecret: true },
              );
            } catch (genErr) {
              if (strict) throw genErr;
              console.warn(`[config-thonnas] ${(genErr as Error).message} Skipping.`);
              skippedImports += 1;
              continue;
            }
            // @intent Persist generated secret to provider (AWS SM for beta, Docker secrets for dev) so subsequent runs read it
            try {
              const providerId = await secretProviderRegistry.store({
                componentKey: providerAggregate?.componentKey ?? providerInstanceKey,
                componentAlias: providerAggregate?.componentAlias,
                componentInstanceKey: providerInstanceKey,
                secretName: importEntry.name,
                env,
                value,
                componentDir: providerEntry?.directory,
              });
              if (!secretsWritten[env]) secretsWritten[env] = { providerId, count: 0 };
              secretsWritten[env].count += 1;
            } catch (storeError) {
              if (process.env.CONFIG_THONNAS_DEBUG) {
                console.warn(
                  `[config-thonnas] Could not persist generated secret "${importEntry.name}" to provider:`,
                  storeError,
                );
              }
            }
          }
        } else {
          // @intent Pass provider dir so env-file backends can read .env.{env} after setup
          const providerComponentKey = providerInstanceKey.split('::')[0];
          const providerEntry = registry.getByKey(providerComponentKey)[0];
          value = await secretProviderRegistry.resolve({
            componentKey: providerAggregate?.componentKey ?? providerInstanceKey,
            componentAlias: providerAggregate?.componentAlias,
            componentInstanceKey: providerInstanceKey,
            secretName: importEntry.name,
            env,
            componentDir: providerEntry?.directory,
          });
          if (!value) {
            const secretTree = secretTrees
              .get(providerInstanceKey)
              ?.get(exportEntry?.moduleAlias ?? ROOT_ALIAS);
            const fallback = readEnvScopedValue(
              secretTree,
              env,
              exportEntry?.selfImportPath,
              exportEntry?.moduleAlias,
            );
            if (fallback !== undefined && fallback !== null) {
              value = String(fallback);
            }
          }
          const secretDefault = getEffectiveDefault(exportEntry, env);
          if (!value && secretDefault !== undefined && secretDefault !== null) {
            value = String(secretDefault);
          }
          if (!value) {
            const msg =
              `Secret "${importEntry.name}" for "${componentKey}" is not available. ` +
              `Run "thonnas config setup" or configure a provider for environment "${env}".`;
            if (secretImportStrict) {
              throw new Error(msg);
            }
            if (importEntry.required !== false) console.warn(`[config-thonnas] ${msg} Skipping.`);
            skippedImports += 1;
            continue;
          }
        }
        imports.push({
          name: importEntry.name,
          provider: providerInstanceKey,
          value,
          secret: true,
          path: resolvedPath,
          cloneTo: normalizeCloneTo(importEntry.cloneTo),
        });
        // @intent Record this secret export for the provider so it can be written to the provider's .env file
        const providerKey = providerInstanceKey.split('::')[0]; // Strip instance suffix
        if (!resolvedExportsByProvider.has(providerKey)) {
          resolvedExportsByProvider.set(providerKey, new Map());
        }
        resolvedExportsByProvider.get(providerKey)!.set(importEntry.name, {
          name: importEntry.name,
          value: value ?? '',
          secret: true,
        });
      }

      // Process internal config entries (local env vars not shared with other components)
      const componentEntryForInternal = registry.getByKey(componentKey)[0];
      const internal: ResolvedInternal[] = [];
      for (const entry of metadata.configInternal) {
        let value: string | undefined;
        if (isGeneratedSourceType(entry.sourceType) && entry.generator) {
          const cacheKey = `${env}:${componentInstanceKey}:CONFIG_INTERNAL__${entry.name}`;
          try {
            value = generatorRegistry.generate(
              entry.generator,
              cacheKey,
              {
                componentDir: componentEntryForInternal?.directory,
                env,
                exportName: entry.name,
                componentKey,
                projectRoot: rootDir,
                rootDomain: rootDomain || undefined,
                infraGitTag: resolvedGitTag,
                deploySlug: resolvedDeploySlug,
              },
              { isSecret: false },
            );
          } catch (genErr) {
            if (strict) throw genErr;
            console.warn(`[config-thonnas] ${(genErr as Error).message} Skipping.`);
            skippedImports += 1;
          }
        } else if (needsSetupInput(entry.sourceType)) {
          const internalDefault = getEffectiveDefault(entry, env);
          value =
            process.env[entry.name] ??
            getProjectConfigValue(projectConfig, env, entry.name) ??
            (internalDefault !== undefined && internalDefault !== null ? String(internalDefault) : undefined);
        } else {
          const internalDefault = getEffectiveDefault(entry, env);
          value = internalDefault !== undefined && internalDefault !== null ? String(internalDefault) : undefined;
        }
        internal.push({
          name: entry.name,
          value,
          secret: false,
          cloneFrom: entry.cloneFrom,
          sourceType: sourceTypeKind(entry.sourceType),
        });
      }
      // Process internal secret entries
      for (const entry of metadata.secretInternal) {
        let value: string | undefined;
        if (isGeneratedSourceType(entry.sourceType) && entry.generator) {
          value = await secretProviderRegistry.resolve({
            componentKey,
            componentAlias,
            componentInstanceKey,
            secretName: entry.name,
            env,
            componentDir: componentEntryForInternal?.directory,
          });
          if (!value) {
            // @intent A backend that could not be read (locked keychain) is not 'missing': never generate and store over it
            secretProviderRegistry.assertNotDegraded(env);
            const cacheKey = `${env}:${componentInstanceKey}:SECRET_INTERNAL__${entry.name}`;
            try {
              value = generatorRegistry.generate(
                entry.generator,
                cacheKey,
                {
                  componentDir: componentEntryForInternal?.directory,
                  env,
                  exportName: entry.name,
                  componentKey,
                  projectRoot: rootDir,
                  rootDomain: rootDomain || undefined,
                  infraGitTag: resolvedGitTag,
                  deploySlug: resolvedDeploySlug,
                },
                { isSecret: true },
              );
            } catch (genErr) {
              if (strict) throw genErr;
              console.warn(`[config-thonnas] ${(genErr as Error).message} Skipping.`);
              skippedImports += 1;
            }
            if (value) {
            try {
              const providerId = await secretProviderRegistry.store({
                componentKey,
                componentAlias,
                componentInstanceKey,
                secretName: entry.name,
                env,
                value,
                componentDir: componentEntryForInternal?.directory,
              });
              if (!secretsWritten[env]) secretsWritten[env] = { providerId, count: 0 };
              secretsWritten[env].count += 1;
            } catch (storeError) {
              if (process.env.CONFIG_THONNAS_DEBUG) {
                console.warn(
                  `[config-thonnas] Could not persist generated internal secret "${entry.name}" to provider:`,
                  storeError,
                );
              }
            }
            }
          }
        } else if (needsSetupInput(entry.sourceType) || sourceTypeKind(entry.sourceType) === 'imported') {
          // @intent Resolve internal user-provided/imported secrets via secret providers (e.g. .env, AWS SM)
          value = await secretProviderRegistry.resolve({
            componentKey,
            componentAlias,
            componentInstanceKey,
            secretName: entry.name,
            env,
            componentDir: componentEntryForInternal?.directory,
          });
        }
        internal.push({
          name: entry.name,
          value,
          secret: true,
          cloneFrom: entry.cloneFrom,
          cloneTo: normalizeCloneTo(entry.cloneTo),
          sourceType: sourceTypeKind(entry.sourceType),
        });
      }

      components.push({
        componentKey,
        componentAlias,
        componentInstanceKey,
        imports,
        internal,
        exports: [], // Populated during writeOutputs when all exports are tracked
      });
    }

    // @intent PHASE: Generate ALL exports (including un-imported ones) so they're available in writeOutputs
    // This ensures all generated exports are in the snapshot and written to .env files
    for (const [componentInstanceKey, metadata] of aggregated.components.entries()) {
      const { componentKey, componentAlias } = metadata;
      const componentEntries = registry.getByKey(componentKey);
      const componentEntry = componentEntries[0];
      if (!componentEntry) continue;

      // Get or create the exports map for this provider
      let providerExports = resolvedExportsByProvider.get(componentKey);
      if (!providerExports) {
        providerExports = new Map();
        resolvedExportsByProvider.set(componentKey, providerExports);
      }

      // Process config exports
      const configExportsForComponent = aggregated.configExports.get(componentInstanceKey);
      if (configExportsForComponent) {
        for (const [exportName, exportEntry] of configExportsForComponent) {
          // Skip if already resolved during import processing
          if (providerExports.has(exportName)) continue;

          let value: string | undefined;

          if (isGeneratedSourceType(exportEntry.sourceType) && exportEntry.generator) {
            const cacheKey = `${env}:${componentInstanceKey}:${exportName}`;
            try {
              value = generatorRegistry.generate(
                exportEntry.generator,
                cacheKey,
                {
                  componentDir: componentEntry.directory,
                  env,
                  exportName,
                  projectRoot: rootDir,
                  rootDomain: rootDomain || undefined,
                  infraGitTag: resolvedGitTag,
                  deploySlug: resolvedDeploySlug,
                },
                { isSecret: false },
              );
            } catch (genErr) {
              if (strict) throw genErr;
              console.warn(`[config-thonnas] ${(genErr as Error).message} Skipping.`);
              skippedImports += 1;
            }
          } else if (exportEntry.provider === 'infra') {
            // @intent Resolve component's own export from infra tree (e.g. TM_AUTH_WEB_EXTERNAL_REDIRECT_URI)
            const infraCandidates = providerResolver.resolveCandidates(
              { type: 'infra' },
              componentKey,
              componentAlias,
              env,
              { strict },
            );
            for (const infraKey of infraCandidates) {
              const infraExport = aggregated.configExports.get(infraKey)?.get(exportName);
              const infraDefault = getEffectiveDefault(infraExport, env);
              if (infraDefault !== undefined && infraDefault !== null) {
                const defaultStr = stringifyConfigValue(infraDefault, exportEntry.format ?? 'string', exportName);
                if (defaultStr !== undefined && defaultStr !== '') {
                  value = defaultStr;
                  break;
                }
              }
              const infraTree = configTrees.get(infraKey)?.get(infraExport?.moduleAlias ?? ROOT_ALIAS);
              const pathToRead = infraExport?.selfImportPath ?? exportEntry.selfImportPath;
              const infraValue = readEnvScopedValue(
                infraTree as Record<string, unknown> | undefined,
                env,
                pathToRead,
                infraExport?.moduleAlias ?? exportEntry.moduleAlias,
                {
                  allowDefaultFallback: true,
                  allowObjects: exportEntry.format === 'json',
                  componentKey: infraExport?.componentKey,
                },
              );
              if (infraValue !== undefined && infraValue !== null) {
                const str = stringifyConfigValue(infraValue, exportEntry.format ?? 'string', exportName);
                // @intent Treat empty string as missing so we try next infra candidate (e.g. infra-docker when infra-cdk has blank)
                if (str !== undefined && str !== '') {
                  value = str;
                  break;
                }
              }
            }
          } else if (exportEntry.selfImportPath) {
            // Resolve from config tree
            const treesForProvider = configTrees.get(componentInstanceKey);
            const tree =
              treesForProvider?.get(componentAlias ?? componentKey) ??
              treesForProvider?.get(componentKey);
            if (tree) {
              const resolved = readEnvScopedValue(
                tree as Record<string, unknown>,
                env,
                exportEntry.selfImportPath,
                exportEntry.moduleAlias,
                { allowDefaultFallback: true, allowObjects: exportEntry.format === 'json' },
              );
              if (resolved !== undefined && resolved !== null) {
                value =
                  typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved);
              }
            }
          }
          // Fall back to default (serialize so objects become JSON, not "[object Object]")
          const exportDefault = getEffectiveDefault(exportEntry, env);
          if (value === undefined && exportDefault !== undefined && exportDefault !== null) {
            const format =
              exportEntry.format ?? (typeof exportDefault === 'object' ? 'json' : 'string');
            value = stringifyConfigValue(exportDefault, format, exportEntry.name);
          }

          if (value !== undefined) {
            providerExports.set(exportName, { name: exportName, value, secret: false });
          }
        }
      }

      // Process secret exports (note: secrets are NOT stored in snapshot)
      const secretExportsForComponent = aggregated.secretExports.get(componentInstanceKey);
      if (secretExportsForComponent) {
        for (const [exportName, exportEntry] of secretExportsForComponent) {
          // Skip if already resolved during import processing
          if (providerExports.has(exportName)) continue;

          let value: string | undefined;
          const providerAggregate = aggregated.components.get(componentInstanceKey);
          const resolveExportFromProviders = () =>
            secretProviderRegistry.resolve({
              componentKey: providerAggregate?.componentKey ?? componentInstanceKey,
              componentAlias: providerAggregate?.componentAlias,
              componentInstanceKey: componentInstanceKey,
              secretName: exportName,
              env,
              componentDir: componentEntry.directory,
            });

          if (isGeneratedSourceType(exportEntry.sourceType) && exportEntry.generator) {
            // @intent Check secret providers first (preserves existing secrets from .env files)
            value = await resolveExportFromProviders();
            if (!value) {
              // @intent A backend that could not be read (locked keychain) is not 'missing': never generate and store over it
              secretProviderRegistry.assertNotDegraded(env);
              const cacheKey = `${env}:${componentInstanceKey}:SECRET__${exportName}`;
              try {
                value = generatorRegistry.generate(
                  exportEntry.generator,
                  cacheKey,
                  {
                    componentDir: componentEntry.directory,
                    env,
                    exportName,
                    componentKey: providerAggregate?.componentKey ?? componentInstanceKey,
                    projectRoot: rootDir,
                    rootDomain: rootDomain || undefined,
                    infraGitTag: resolvedGitTag,
                    deploySlug: resolvedDeploySlug,
                  },
                  { isSecret: true },
                );
              } catch (genErr) {
                if (strict) throw genErr;
                console.warn(`[config-thonnas] ${(genErr as Error).message} Skipping.`);
                skippedImports += 1;
              }
              if (value) {
              // @intent Persist generated secret to provider so subsequent runs read it (no regeneration)
              try {
                const providerId = await secretProviderRegistry.store({
                  componentKey: providerAggregate?.componentKey ?? componentInstanceKey,
                  componentAlias: providerAggregate?.componentAlias,
                  componentInstanceKey,
                  secretName: exportName,
                  env,
                  value,
                  componentDir: componentEntry.directory,
                });
                if (!secretsWritten[env]) secretsWritten[env] = { providerId, count: 0 };
                secretsWritten[env].count += 1;
              } catch (storeError) {
                if (process.env.CONFIG_THONNAS_DEBUG) {
                  console.warn(
                    `[config-thonnas] Could not persist generated secret "${exportName}" to provider:`,
                    storeError,
                  );
                }
              }
              }
            }
          } else if (
            needsSetupInput(exportEntry.sourceType) ||
            sourceTypeKind(exportEntry.sourceType) === 'imported'
          ) {
            // @intent Rematerialize setup-collected secret exports from providers into .env
            value = await resolveExportFromProviders();
          } else if (exportEntry.selfImportPath) {
            // @intent Mirror the config-export fallback above (selfImportPath -> read from the
            // already-merged tree) for a "generated" secret export with no .generator -- e.g. an
            // infra derivation's resolverModule already computed the real value (a managed
            // strategy's credentials) into secretTrees; there is nothing to generate or fetch
            // from a secrets provider by name, the value is just sitting in the tree already.
            const treesForProvider = secretTrees.get(componentInstanceKey);
            const tree = treesForProvider?.get(exportEntry.moduleAlias ?? ROOT_ALIAS);
            if (tree) {
              const resolved = readEnvScopedValue(
                tree as Record<string, unknown>,
                env,
                exportEntry.selfImportPath,
                exportEntry.moduleAlias,
                { allowDefaultFallback: true },
              );
              if (resolved !== undefined && resolved !== null && resolved !== '') {
                value = typeof resolved === 'object' ? JSON.stringify(resolved) : String(resolved);
              }
            }
          }

          // @intent A "generated" secret export with selfImportPath but no .generator (e.g.
          // DBT_MONGO_USERNAME) has no tree entry at all outside an env with a managed-connection
          // infra derivation (staging/production) -- in development there is nothing to read above,
          // so without this fallback the secret is silently never written to .env. Mirrors the
          // non-secret config-export fallback-to-default a few dozen lines above.
          if (value === undefined) {
            const secretDefault = getEffectiveDefault(exportEntry, env);
            if (secretDefault !== undefined && secretDefault !== null) {
              value = typeof secretDefault === 'object' ? JSON.stringify(secretDefault) : String(secretDefault);
            }
          }

          if (value !== undefined) {
            providerExports.set(exportName, { name: exportName, value, secret: true });
          }
        }
      }
    }

    envResolutions.push({ env, components, resolvedExportsByProvider });

    // Persist project config (includes generated values) so EC2 deploy can read from committed config
    await saveProjectConfig(rootDir, projectConfig);
  }

  // @intent In dry-run mode, return preview without writing outputs
  if (options.dryRun) {
    return {
      environments: envResolutions,
      outputDir,
      dryRunPreview: allDryRunPreview,
      ...(eventWarnings.length > 0 && { eventWarnings }),
    };
  }

  // @intent Phase 4: decide per env (a degrading keychain probe throws here with its hint, before any file is written)
  const omitByEnv = new Map<string, boolean>();
  for (const er of envResolutions) {
    omitByEnv.set(er.env, await secretProviderRegistry.keepsSecretsOutOfFiles(er.env));
  }
  await writeOutputs(envResolutions, outputDir, registry, aggregated, {
    omit: omitByEnv,
    deferred: deferredEnvs,
    sink: options.collectSecretEnv,
    writeFiles: options.writeFiles !== false,
    projectRoot: rootDir,
  });
  // @intent The env files just written belong to this deploy slug (or to none); record it for commands that read them later
  if (options.writeFiles !== false) {
    for (const er of envResolutions) await recordResolvedDeploySlug(rootDir, er.env, resolvedDeploySlug);
  }

  // @intent A caller-supplied registry must not stay in deferred mode after this resolve
  for (const envName of deferredEnvs) secretProviderRegistry.deferSecretReads(envName, false);

  const secretsSummary = Object.entries(secretsWritten).map(([env, { providerId, count }]) => ({
    env,
    providerId,
    count,
  }));

  return {
    environments: envResolutions,
    outputDir,
    ...(skippedImports > 0 && { skippedImports }),
    ...(secretsSummary.length > 0 && { secretsSummary }),
    ...(eventWarnings.length > 0 && { eventWarnings }),
  };
};

// @intent Normalize cloneTo to always be an array (or undefined if not present)
const normalizeCloneTo = (cloneTo: string | string[] | undefined): string[] | undefined => {
  if (!cloneTo) {
    return undefined;
  }
  if (Array.isArray(cloneTo)) {
    return cloneTo.length > 0 ? cloneTo : undefined;
  }
  return [cloneTo];
};

// @intent Read existing .env.{env} into a Map so user-provided internal values can be preserved
const loadExistingEnvFile = async (componentDir: string, env: string): Promise<Map<string, string>> => {
  const envPath = path.join(componentDir, `.env.${env}`);
  const vars = new Map<string, string>();
  try {
    const raw = await fs.readFile(envPath, 'utf8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      vars.set(key, trimmed.slice(eq + 1).trim());
    }
  } catch {
    // file missing
  }
  return vars;
};

// @intent Write .env files to each component's folder. Project config is saved in resolution loop.
const writeOutputs = async (
  resolution: EnvironmentResolution[],
  outputDir: string,
  registry: ComponentRegistry,
  aggregated: AggregatedMetadata,
  policy: SecretOutputPolicy,
): Promise<void> => {
  for (const env of resolution) {
    const omitSecrets = policy.omit.get(env.env) === true;
    if (policy.writeFiles) await updateSecretsMarker(policy.projectRoot, env.env, omitSecrets, policy.deferred?.has(env.env) === true);
    for (const component of env.components) {
      // Get the component's directory from registry
      const componentEntry = registry.getByKey(component.componentKey)[0];
      if (!componentEntry) {
        console.warn(`No registry entry for component "${component.componentKey}", skipping env file generation.`);
        continue;
      }
      const existingEnv = await loadExistingEnvFile(componentEntry.directory, env.env);
      // Write .env.{env} file directly to the component's folder
      const filePath = path.join(componentEntry.directory, `.env.${env.env}`);
      const lines = [
        `# Generated by config-thonnas`,
        `# Component: ${component.componentKey}`,
        component.componentAlias ? `# Alias: ${component.componentAlias}` : undefined,
        `# Environment: ${env.env}`,
        omitSecrets ? `# ${SECRETS_OMITTED_NOTE}` : undefined,
        '',
      ].filter(Boolean) as string[];
      const instanceKeyForSink = component.componentAlias
        ? `${component.componentKey}::${component.componentAlias}`
        : component.componentKey;
      // @intent Every secret-derived line goes through here: recorded for `config get --secrets`, written to the file only when files may hold secrets
      const emitSecret = (name: string, value: string): void => {
        policy.sink?.push({ instanceKey: instanceKeyForSink, componentKey: component.componentKey, name, value });
        if (!omitSecrets) lines.push(`${name}=${value}`);
      };
      // Build a lookup map of all resolved values for cloneFrom resolution (imports + this component's exports)
      const resolvedValues = new Map<string, string>();
      component.imports.forEach((resolved) => {
        if (resolved.value !== undefined) {
          resolvedValues.set(resolved.name, resolved.value);
        }
      });

      const componentInstanceKey = component.componentAlias
        ? `${component.componentKey}::${component.componentAlias}`
        : component.componentKey;
      const configExportsForComponent = aggregated.configExports.get(componentInstanceKey);
      const secretExportsForComponent = aggregated.secretExports.get(componentInstanceKey);
      // Pre-fill resolvedValues with this component's exports so internal cloneFrom can reference them (e.g. PORT cloneFrom API_NEST_*_PORT)
      // @intent Mirror the full export-value computation used below when actually writing the
      // exports section (provider resolution -> config-tree read via selfImportPath -> static
      // default), not just the provider/default cases -- otherwise cloneFrom silently resolves to
      // empty for any export whose value comes from reading selfImportPath off this component's own
      // config tree (confirmed: STORE_CORS cloneFrom API_MEDUSA_STORE_CORS, and NODE_ENV cloneFrom
      // THONNAS_ENV, both came out empty because this pre-fill never attempted the tree read that
      // the later "write exports" loop does).
      if (configExportsForComponent) {
        for (const [exportName, exportEntry] of configExportsForComponent) {
          if (resolvedValues.has(exportName)) continue;
          const resolvedExport =
            env.resolvedExportsByProvider?.get(component.componentKey)?.get(exportName);
          let value: string | undefined;
          if (resolvedExport) {
            value = resolvedExport.value;
          } else {
            const tree =
              aggregated.configTrees.get(componentInstanceKey)?.get(component.componentAlias ?? component.componentKey) ??
              aggregated.configTrees.get(componentInstanceKey)?.get(ROOT_ALIAS);
            if (tree && exportEntry.selfImportPath) {
              let raw = readEnvScopedValue(
                tree as Record<string, unknown>,
                env.env,
                exportEntry.selfImportPath,
                exportEntry.moduleAlias,
                { allowDefaultFallback: true, allowObjects: exportEntry.format === 'json' },
              );
              if (raw === undefined && exportEntry.selfImportPath.startsWith('config.')) {
                raw = readEnvScopedValue(
                  tree as Record<string, unknown>,
                  env.env,
                  exportEntry.selfImportPath.replace(/^config\./, ''),
                  exportEntry.moduleAlias,
                  { allowDefaultFallback: true, allowObjects: exportEntry.format === 'json' },
                );
              }
              if (raw !== undefined && raw !== null) {
                value = typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
              }
            }
          }
          if (value === undefined) {
            const exportDefault = getEffectiveDefault(exportEntry, env.env);
            if (exportDefault !== undefined && exportDefault !== null) {
              const format =
                exportEntry.format ??
                (typeof exportDefault === 'object' ? 'json' : 'string');
              value = stringifyConfigValue(exportDefault, format, exportEntry.name);
            }
          }
          if (value !== undefined) resolvedValues.set(exportName, value);
        }
      }
      if (secretExportsForComponent) {
        for (const [exportName] of secretExportsForComponent) {
          if (resolvedValues.has(exportName)) continue;
          const resolvedExport =
            env.resolvedExportsByProvider?.get(component.componentKey)?.get(exportName);
          if (resolvedExport) resolvedValues.set(exportName, resolvedExport.value);
        }
      }

      // Write each resolved import as NAME=value (config) or SECRET__NAME=value (secret).
      component.imports.forEach((resolved) => {
        const varName = resolved.secret ? `SECRET__${resolved.name}` : resolved.name;
        const value = resolved.value ?? '';
        const put = (name: string): void => (resolved.secret ? emitSecret(name, value) : void lines.push(`${name}=${value}`));
        put(varName);
        // Write cloned env vars (for library-expected names like OTEL_EXPORTER_OTLP_ENDPOINT)
        if (resolved.cloneTo && resolved.cloneTo.length > 0) {
          for (const clonedName of resolved.cloneTo) {
            put(resolved.secret ? `SECRET__${clonedName}` : clonedName);
          }
        }
      });

      // Write internal env vars (local to this component, not shared)
      if (component.internal && component.internal.length > 0) {
        lines.push('');
        lines.push('# Internal env vars (component-local)');
        for (const entry of component.internal) {
          const varName = entry.secret ? `SECRET__${entry.name}` : entry.name;
          let value = entry.value ?? '';
          // Handle cloneFrom - copy value from another resolved env var
          if (entry.cloneFrom) {
            const sourceValue = resolvedValues.get(entry.cloneFrom);
            if (sourceValue !== undefined) {
              value = sourceValue;
            }
          }
          // Preserve user-provided internal values from existing .env when resolve has no default
          if (
            needsSetupInput(entry.sourceType) &&
            (value === undefined || value === '') &&
            existingEnv.has(entry.name)
          ) {
            value = existingEnv.get(entry.name) ?? '';
          }
          if (value) {
            resolvedValues.set(entry.name, value);
          }
          if (entry.secret) emitSecret(varName, value);
          else lines.push(`${varName}=${value}`);
          // Write cloneTo targets WITHOUT SECRET__ prefix (services may require exact names like DATABASE_PASSWORD)
          if (entry.secret && entry.cloneTo && entry.cloneTo.length > 0) {
            for (const clonedName of entry.cloneTo) {
              emitSecret(clonedName, value);
            }
          }
        }
      }

      // @intent Write ALL exports to this component's .env file so they're available for `config get` and db-migrate
      // This ensures all exported values are in the exporter's .env, not just ones that were imported
      if (
        (configExportsForComponent && configExportsForComponent.size > 0) ||
        (secretExportsForComponent && secretExportsForComponent.size > 0)
      ) {
        lines.push('');
        lines.push('# Exports (values this component provides to others)');

        // Write config exports — include every export from config with resolved value
        if (configExportsForComponent) {
          for (const [exportName, exportEntry] of configExportsForComponent) {
            let value: string | undefined = resolvedValues.get(exportName);
            if (value === undefined) {
              const resolvedExport =
                env.resolvedExportsByProvider?.get(component.componentKey)?.get(exportName);
              if (resolvedExport) {
                value = resolvedExport.value;
              } else {
                // Resolve from this component's config tree when not in resolvedExportsByProvider
                const tree =
                  aggregated.configTrees.get(componentInstanceKey)?.get(component.componentAlias ?? component.componentKey) ??
                  aggregated.configTrees.get(componentInstanceKey)?.get(ROOT_ALIAS);
                if (tree && exportEntry.selfImportPath) {
                  let raw = readEnvScopedValue(
                    tree as Record<string, unknown>,
                    env.env,
                    exportEntry.selfImportPath,
                    exportEntry.moduleAlias,
                    { allowDefaultFallback: true, allowObjects: exportEntry.format === 'json' },
                  );
                  if (raw === undefined && exportEntry.selfImportPath.startsWith('config.')) {
                    raw = readEnvScopedValue(
                      tree as Record<string, unknown>,
                      env.env,
                      exportEntry.selfImportPath.replace(/^config\./, ''),
                      exportEntry.moduleAlias,
                      { allowDefaultFallback: true, allowObjects: exportEntry.format === 'json' },
                    );
                  }
                  if (raw !== undefined && raw !== null) {
                    value =
                      typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
                  }
                }
                if (value === undefined) {
                  const exportDefault = getEffectiveDefault(exportEntry, env.env);
                  if (exportDefault !== undefined && exportDefault !== null) {
                    const format =
                      exportEntry.format ??
                      (typeof exportDefault === 'object' ? 'json' : 'string');
                    value = stringifyConfigValue(exportDefault, format, exportEntry.name);
                  }
                }
              }
            }
            if (value !== undefined) {
              lines.push(`${exportName}=${value}`);
              resolvedValues.set(exportName, value);
            }
          }
        }

        // Write secret exports — include every export from secrets with resolved value
        if (secretExportsForComponent) {
          for (const [exportName, exportEntry] of secretExportsForComponent) {
            let value: string | undefined = resolvedValues.get(exportName);
            if (value === undefined) {
              const resolvedExport =
                env.resolvedExportsByProvider?.get(component.componentKey)?.get(exportName);
              if (resolvedExport) value = resolvedExport.value;
            }
            if (value !== undefined) {
              emitSecret(`SECRET__${exportName}`, value);
              resolvedValues.set(exportName, value);
              // Write cloneTo without SECRET__ prefix (SDK names like AWS_ACCESS_KEY_ID)
              const cloneTo = normalizeCloneTo(exportEntry.cloneTo);
              if (cloneTo) {
                for (const clonedName of cloneTo) {
                  emitSecret(clonedName, value);
                }
              }
            }
          }
        }
      }
      if (policy.writeFiles) await fs.writeFile(filePath, `${lines.join('\n')}\n`, 'utf-8');
    }
  }
};

const SECRETS_OMITTED_NOTE =
  'Secrets are injected from the active secret manager when you start the stack (thonnas config get --secrets --reveal).';

/** Values-free marker telling infra-docker that env files omit secrets for this env (so a failed secret fetch must stop the start). */
export const secretsMarkerPath = (projectRoot: string, env: string): string =>
  path.join(projectRoot, 'project', 'generated', 'config', `secrets-injected.${env.replace(/[\\/]/g, '_')}`);

const updateSecretsMarker = async (projectRoot: string, env: string, omit: boolean, deferred = false): Promise<void> => {
  const file = secretsMarkerPath(projectRoot, env);
  if (!omit) {
    await fs.rm(file, { force: true });
    return;
  }
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, `${JSON.stringify({ env, writtenAt: new Date().toISOString(), ...(deferred ? { deferred: true } : {}) })}\n`, 'utf-8');
};

interface ReadEnvValueOptions {
  allowDefaultFallback?: boolean;
  allowObjects?: boolean;
  /** When set, read from envBlock[componentKey] (used by infra config tree keyed by component) */
  componentKey?: string;
}

// @intent Serialize provider config values to strings (or JSON) suitable for .env output.
const stringifyConfigValue = (
  value: unknown,
  format: 'string' | 'json',
  exportName: string,
): string | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (format === 'json') {
    if (typeof value === 'string') {
      return value;
    }
    try {
      return JSON.stringify(value);
    } catch (error) {
      throw new Error(
        `Failed to serialize config export "${exportName}" as JSON: ${(error as Error).message}`,
      );
    }
  }
  if (typeof value === 'object') {
    throw new Error(
      `Config export "${exportName}" resolved to a structured value. Mark the export with "format": "json" to allow JSON serialization.`,
    );
  }
  return String(value);
};

// @intent Read a value from a component's config/secrets tree, honoring env/default fallbacks.
const readEnvScopedValue = (
  tree: Record<string, unknown> | undefined,
  env: string,
  pathValue?: string,
  moduleAlias?: string,
  options: ReadEnvValueOptions = {},
): unknown => {
  if (!tree || !pathValue) {
    return undefined;
  }
  const envBlock = selectEnvBlock(tree, env, options.allowDefaultFallback !== false);
  if (!envBlock) {
    return undefined;
  }
  const readBlock =
    options.componentKey && typeof envBlock[options.componentKey] === 'object'
      ? (envBlock[options.componentKey] as Record<string, unknown>)
      : envBlock;
  const value = readPathValue(readBlock, pathValue) ?? (moduleAlias ? readPathValue(readBlock, trimAlias(pathValue, moduleAlias)) : undefined);
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'object' && !options.allowObjects) {
    return undefined;
  }
  return value;
};

// @intent Select the appropriate env block (or default) from a tree before reading nested keys.
const selectEnvBlock = (
  tree: Record<string, unknown>,
  env: string,
  allowDefaultFallback: boolean,
): Record<string, unknown> | undefined => {
  const candidate = tree[env];
  if (candidate && typeof candidate === 'object') {
    return candidate as Record<string, unknown>;
  }
  if (allowDefaultFallback) {
    const defaultBlock = tree.default;
    if (defaultBlock && typeof defaultBlock === 'object') {
      return defaultBlock as Record<string, unknown>;
    }
  }
  return tree;
};

// @intent Walk a dot-separated path (foo.bar.baz) and return the nested value if present.
const readPathValue = (block: Record<string, unknown>, pathValue: string): unknown => {
  const segments = pathValue.split('.').filter(Boolean);
  let current: unknown = block;
  for (const segment of segments) {
    if (!current || typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
};

// @intent When module aliases prefix config paths, strip the alias so shared configs can be reused.
const trimAlias = (pathValue: string, alias: string): string => {
  if (pathValue.startsWith(`${alias}.`)) {
    return pathValue.slice(alias.length + 1);
  }
  return pathValue;
};


