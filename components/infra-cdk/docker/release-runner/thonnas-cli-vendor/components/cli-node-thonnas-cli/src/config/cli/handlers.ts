import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { resolveProject, type SecretsWrittenSummary } from '../resolution/resolution-engine';
import { loadAggregatedMetadata } from '../resolution/aggregate';
import { SecretProviderRegistry } from '../resolution/secret-provider-registry';
import { resolveRequiredEnv } from '../resolution/env-resolver';
import { parseRegenerateFilters, formatFilterHelp } from '../resolution/regenerate-filter';
import {
  loadProjectConfig,
  saveProjectConfig,
  getProjectConfigValue,
  getProjectConfigValueEnvOnly,
} from '../utils/project-config';
import { getEffectiveDefault } from '../utils/default-by-env';
import type { RegenerateOptions } from '../types';
import { pathExists, resolveProjectRoot } from '../utils/fs-helpers';
import { setRequestProjectRoot } from '../utils/request-context';
import { ComponentRegistry } from '../discovery/component-registry';
import { findDanglingResolutions } from '../resolution/strategy-requirement-resolver';
import { readStrategyMapping } from '../../lib/strategy-mapping';
import { Logger } from '../../lib/logger';
import { readGuideSummary, resolveInsidePackage } from '../../lib/guide-verify';
import { runConfigSetupAfterScripts } from '../../lib/build-orchestrator';
import { needsSetupInput, scriptOrUserProvidedSpec } from '../utils/source-type';
import type { SourceTypeSpec } from '../utils/source-type';
import { ScriptLookupCache, lookupScriptSecretValue } from './script-or-user-provided';
import { verifyEnteredValues, type TrackedValue } from './verify-after-setup';
import { warnPlaintextSecrets } from './plaintext-warning';

export interface ConfigHandlerContext {
  projectRoot?: string;
  environments?: string[];
  outputDir?: string;
  inputFile?: string;
  nonInteractive?: boolean;
  prompt?: (message: string) => Promise<string>;
  flags?: Record<string, unknown>;
  /** Explicit infra component key to use for derivations (otherwise all infra components run) */
  infraKey?: string;
  /** Skip running infra derivations (use existing generated files) */
  skipInfraDerivations?: boolean;
  /** Raw regenerate flag values from CLI (will be parsed into RegenerateOptions) */
  regenerate?: string | string[] | boolean;
  /** If true, show what would be regenerated without making changes */
  dryRun?: boolean;
  /** When true, setup skips running resolve after gathering user-provided values */
  skipResolve?: boolean;
  /** When true (default), fail on unresolved providers; when false, warn and skip */
  strict?: boolean;
  /** Git ref for deploy context; overrides THONNAS_GIT_TAG for this resolve */
  gitTag?: string;
  /** Deploy namespace slug; overrides THONNAS_DEPLOY_SLUG for this resolve */
  deploySlug?: string;
  /** Skip project/config.json generated cache (e.g. optional CLI flags present with no value) */
  bypassGeneratedConfigCache?: boolean;
  /** Limit setup to a single component key (e.g. ai-llm-cursor-cli) */
  componentFilter?: string;
}

export interface GetVarsContext {
  projectRoot?: string;
  /** Environment name (e.g., 'development', 'production') */
  env?: string;
  /** List of variable names to get (env resolution when component not set); output JSON */
  vars?: string[];
  /** Single env var name; resolve and return raw value only (for piping). Mutually exclusive with vars. */
  var?: string;
  /** When set with key, read from this component's thonnas-config.json config section instead of env */
  component?: string;
  /** When set with component and key, read from this module's thonnas-config.json under component (requires component) */
  module?: string;
  /** Single config key to read from component config (used with component) */
  key?: string;
}

export interface GetVarsResult {
  success: boolean;
  /** Map of variable name to resolved value */
  resolved: Record<string, string>;
  /** Variables that could not be found */
  missing: string[];
  /** Warning messages */
  warnings: string[];
}

export interface ConfigHandlerResult {
  success: boolean;
  message?: string;
  data?: unknown;
  outputDir?: string;
  /** Path to project/config.json when resolve wrote config cache there */
  configCachePath?: string;
  /** Per-env summary of which secrets manager was used and how many secrets were written */
  secretsSummary?: SecretsWrittenSummary[];
}

export interface ConfigUpdateContext {
  projectRoot?: string;
  /** Secret key name (e.g. DATABASE_PASSWORD) to force-write */
  key: string;
  /** New value to write into the secrets provider */
  value: string;
  /** Environments to update (default: development) */
  environments?: string[];
  /** If set, only update for this component key */
  component?: string;
}

export type PromptHandler = ((message: string) => Promise<string>) & { close?: () => void };

// @intent Execute config resolution and surface snapshot metadata for the CLI
export const handleResolve = async (context: ConfigHandlerContext = {}): Promise<ConfigHandlerResult> => {
  const projectRoot = await resolveProjectRoot(context.projectRoot ?? process.cwd());
  setRequestProjectRoot(projectRoot);
  try {
    const result = await handleResolveImpl(context, projectRoot);
    // @intent AC-6.5: plaintext values still resolve, with one warning about them per env
    for (const env of context.environments?.length ? context.environments : ['development']) {
      await warnPlaintextSecrets({ projectRoot, env });
    }
    return result;
  } finally {
    setRequestProjectRoot(undefined);
  }
};

async function handleResolveImpl(
  context: ConfigHandlerContext,
  projectRoot: string,
): Promise<ConfigHandlerResult> {
  const environments = context.environments?.length ? context.environments : ['development'];
  const defaultOutputBase = path.join(projectRoot, 'project', 'generated', 'config');
  const outputDir = context.outputDir ?? defaultOutputBase;

  // @intent Fail closed (AC-3.3, FEAT-011): config resolve only ever reads
  // .thonnas/strategy-mapping.json -- it never prompts, never calls AI, never
  // re-derives a guess. If a recorded resolution's component is no longer
  // installed, that must be a loud error here, not a silent fallback.
  const strategyMapping = await readStrategyMapping(projectRoot);
  if (strategyMapping.resolutions.length > 0) {
    const registry = await ComponentRegistry.load(projectRoot);
    const danglingErrors = findDanglingResolutions(strategyMapping, registry);
    if (danglingErrors.length > 0) {
      return {
        success: false,
        message: [
          'Strategy resolution is out of date -- .thonnas/strategy-mapping.json references components that are no longer installed:',
          ...danglingErrors.map((e) => `  - ${e}`),
        ].join('\n'),
      };
    }
  }

  // @intent Parse regenerate filters from CLI flags
  let regenerateOptions: RegenerateOptions | undefined;
  if (context.regenerate !== undefined) {
    regenerateOptions = parseRegenerateFilters(context.regenerate);

    // @intent Handle --regenerate help
    if (regenerateOptions.isHelp) {
      return {
        success: true,
        message: formatFilterHelp(),
      };
    }
  }


  const result = await resolveProject({
    rootDir: projectRoot,
    environments,
    outputDir,
    infraKey: context.infraKey,
    skipInfraDerivations: context.skipInfraDerivations,
    regenerate: regenerateOptions,
    dryRun: context.dryRun,
    strict: context.strict !== false,
    gitTag: context.gitTag,
    deploySlug: context.deploySlug,
    bypassGeneratedConfigCache: context.bypassGeneratedConfigCache,
  });

  // @intent Handle dry-run output
  if (context.dryRun && result.dryRunPreview) {
    if (result.dryRunPreview.length === 0) {
      return {
        success: true,
        message: 'No generated values would be regenerated with the specified filters.',
      };
    }

    const lines = ['Would regenerate:'];
    for (const entry of result.dryRunPreview) {
      lines.push(`  ${entry.componentKey}/${entry.exportName} (${entry.generatorType})`);
    }
    lines.push('');
    lines.push(`${result.dryRunPreview.length} value(s) would be regenerated. Run without --dry-run to apply.`);

    return {
      success: true,
      message: lines.join('\n'),
      data: { dryRunPreview: result.dryRunPreview },
    };
  }

  const generatedCount = result.environments.reduce((sum, e) => sum + e.components.length, 0);
  const envSummary = `Resolved configuration for ${environments.length} environment${environments.length === 1 ? '' : 's'}. Generated .env for ${generatedCount} component${generatedCount === 1 ? '' : 's'}.`;
  const skipSummary =
    result.skippedImports != null && result.skippedImports > 0
      ? ` Skipped ${result.skippedImports} unresolved import${result.skippedImports === 1 ? '' : 's'}.`
      : '';
  return {
    success: true,
    message: envSummary + skipSummary,
    data: result,
    configCachePath: path.join(projectRoot, 'project', 'config.json'),
    secretsSummary: result.secretsSummary,
  }
}

// @intent Placeholder handler until provider-level apply logic is implemented
export const handleApply = async (): Promise<ConfigHandlerResult> => {
  return {
    success: true,
    message: 'Config apply currently delegates to infra providers; no action performed.',
  };
};

const CONFIG_FILE_NAME = 'thonnas-config.json';

// @intent Resolve config file path: component root or component/module_path/module_name when module is set
async function getConfigPathForComponentAndModule(
  projectRoot: string,
  componentKey: string,
  moduleName?: string,
): Promise<{ configPath: string; componentDir: string } | null> {
  if (moduleName?.trim()) {
    const registry = await ComponentRegistry.load(projectRoot);
    const entries = registry.getByKey(componentKey);
    const entry = entries[0];
    if (!entry?.modulePath) return null;
    const moduleDir = path.join(entry.directory, entry.modulePath, moduleName.trim());
    const configPath = path.join(moduleDir, CONFIG_FILE_NAME);
    if (!(await pathExists(configPath))) return null;
    return { configPath, componentDir: entry.directory };
  }
  const componentDir = path.join(projectRoot, 'components', componentKey);
  const configPath = path.join(componentDir, CONFIG_FILE_NAME);
  if (!(await pathExists(configPath))) return null;
  return { configPath, componentDir };
}

// @intent Resolve env var names that map to config.{key} from internal and exports; env/.env overrides config
async function getComponentConfigValue(
  projectRoot: string,
  componentKey: string,
  env: string,
  key: string,
  moduleName?: string,
): Promise<string> {
  const resolved = await getConfigPathForComponentAndModule(projectRoot, componentKey, moduleName);
  if (!resolved) return '';
  const { configPath, componentDir } = resolved;
  const configKeyPath = `config.${key}`;

  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const data = JSON.parse(raw) as {
      config?: Record<string, Record<string, unknown>>;
      internal?: Array<{ name: string; path?: string; selfImportPath?: string }>;
      exports?: Array<{ name: string; path?: string; selfImportPath?: string }>;
    };

    // @intent If any internal or export maps this config key to an env var, resolve env first (env overrides config). Schema: internal uses "path"; exports use "selfImportPath". Support both on each for compatibility. Match both "config.<key>" and bare "<key>" (e.g. connection.internal.host).
    const envVarNames: string[] = [];
    const pathMatches = (p: string | undefined): boolean =>
      p === configKeyPath || p === key;
    for (const entry of data.internal ?? []) {
      if (entry.name && (pathMatches(entry.path) || pathMatches(entry.selfImportPath))) envVarNames.push(entry.name);
    }
    for (const entry of data.exports ?? []) {
      if (entry.name && (pathMatches(entry.selfImportPath) || pathMatches(entry.path))) envVarNames.push(entry.name);
    }
    for (const envVarName of envVarNames) {
      const fromProcess = process.env[envVarName];
      if (fromProcess !== undefined && fromProcess !== '') return fromProcess;
      const envVars = await loadComponentEnvFile(componentDir, env);
      const fromEnvFile = envVars.get(envVarName);
      if (fromEnvFile !== undefined && fromEnvFile !== '') return fromEnvFile;
    }

    const config = data?.config;
    if (!config || typeof config !== 'object') return '';
    const envBlock = config[env];
    let value: unknown =
      envBlock && typeof envBlock === 'object' && key in envBlock
        ? envBlock[key]
        : undefined;
    if (value === undefined && config.default && typeof config.default === 'object' && key in config.default) {
      value = config.default[key];
    }
    if (value === undefined || value === null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '';
  } catch {
    return '';
  }
}

// @intent Get environment variables by looking up exports and reading from component .env files
// @intent When component + key are set, read from that component's thonnas-config.json config section (config[env][key] ?? config.default[key] ?? "")
// @intent Output is JSON for easy parsing: { resolved: {}, missing: [], warnings: [] }
export const handleGet = async (context: GetVarsContext = {}): Promise<GetVarsResult> => {
  const projectRoot = await resolveProjectRoot(context.projectRoot ?? process.cwd());
  setRequestProjectRoot(projectRoot);
  try {
    return await handleGetImpl(
      projectRoot,
      context.env ?? 'development',
      context.vars ?? [],
      context.component,
      context.key,
      context.module,
      context.var,
    );
  } finally {
    setRequestProjectRoot(undefined);
  }
};

async function handleGetImpl(
  projectRoot: string,
  env: string,
  vars: string[],
  componentKey?: string,
  singleKey?: string,
  moduleName?: string,
  singleVar?: string,
): Promise<GetVarsResult> {
  // @intent When --component and --key are provided, read from component's (or module's) config section only
  if (componentKey?.trim() && singleKey?.trim()) {
    const value = await getComponentConfigValue(
      projectRoot,
      componentKey.trim(),
      env,
      singleKey.trim(),
      moduleName?.trim() || undefined,
    );
    return {
      success: true,
      resolved: { [singleKey.trim()]: value },
      missing: [],
      warnings: [],
    };
  }

  // @intent When --var is provided, resolve single env var and return (raw value for piping)
  if (singleVar?.trim()) {
    const result = await resolveRequiredEnv([singleVar.trim()], env, projectRoot);
    const resolved: Record<string, string> = {};
    for (const [k, v] of result.resolved) resolved[k] = v;
    return {
      success: result.missing.length === 0,
      resolved,
      missing: result.missing,
      warnings: result.warnings,
    };
  }

  const effectiveVars = vars.length > 0 ? vars : (singleKey ? [singleKey] : []);
  if (effectiveVars.length === 0) {
    return {
      success: true,
      resolved: {},
      missing: [],
      warnings: ['No variables specified. Use --vars <list>, --var <name>, or --key with --component.'],
    };
  }

  const result = await resolveRequiredEnv(effectiveVars, env, projectRoot);

  // Convert Map to plain object for JSON serialization
  const resolved: Record<string, string> = {};
  for (const [key, value] of result.resolved) {
    resolved[key] = value;
  }

  return {
    success: result.missing.length === 0,
    resolved,
    missing: result.missing,
    warnings: result.warnings,
  };
}

// @intent Force-write a secret into the secrets provider (rotate key) for given env(s)
export const handleUpdate = async (context: ConfigUpdateContext): Promise<ConfigHandlerResult> => {
  const projectRoot = await resolveProjectRoot(context.projectRoot ?? process.cwd());
  setRequestProjectRoot(projectRoot);
  try {
    return await handleUpdateImpl(context, projectRoot);
  } finally {
    setRequestProjectRoot(undefined);
  }
};

async function handleUpdateImpl(
  context: ConfigUpdateContext,
  projectRoot: string,
): Promise<ConfigHandlerResult> {
  const key = context.key?.trim();
  const value = context.value?.trim();
  if (!key || value === undefined) {
    throw new Error('Both --key and --value are required for config update.');
  }
  const environments = context.environments?.length ? context.environments : ['development'];
  const componentFilter = context.component?.trim();

  const secretProviderRegistry = await SecretProviderRegistry.create(projectRoot);
  const { aggregated, registry } = await loadAggregatedMetadata(projectRoot);

  let written = 0;

  for (const env of environments) {
    // Secret exports (user-provided secrets declared in thonnas-secrets)
    for (const [componentInstanceKey, exports] of aggregated.secretExports.entries()) {
      const aggregate = aggregated.components.get(componentInstanceKey);
      if (!aggregate) continue;
      if (componentFilter && aggregate.componentKey !== componentFilter) continue;
      if (!exports.has(key)) continue;
      await secretProviderRegistry.store({
        componentKey: aggregate.componentKey,
        componentAlias: aggregate.componentAlias,
        componentInstanceKey,
        secretName: key,
        env,
        value,
      });
      written += 1;
    }

    // Secret internal (component-internal user-provided secrets)
    for (const [componentInstanceKey, aggregate] of aggregated.components.entries()) {
      if (componentFilter && aggregate.componentKey !== componentFilter) continue;
      const entries = aggregate.secretInternal ?? [];
      const match = entries.find((e) => e.name === key);
      if (!match) continue;
      const entriesForDir = registry.getByKey(aggregate.componentKey);
      const componentDir = entriesForDir[0]?.directory;
      await secretProviderRegistry.store({
        componentKey: aggregate.componentKey,
        componentAlias: aggregate.componentAlias,
        componentInstanceKey,
        secretName: key,
        env,
        value,
        componentDir,
      });
      written += 1;
    }
  }

  if (written === 0) {
    const hint = componentFilter
      ? `No secret named "${key}" found for component "${componentFilter}". Check thonnas-secrets metadata.`
      : `No secret named "${key}" found in project metadata. Check thonnas-secrets exports and secretInternal.`;
    throw new Error(hint);
  }

  const envList = environments.length === 1 ? environments[0] : environments.join(', ');
  return {
    success: true,
    message: `Updated secret "${key}" in ${written} place(s) for environment(s): ${envList}.`,
    data: { key, written, environments },
  };
}

interface InputValueMap {
  [env: string]: {
    [component: string]: Record<string, string>;
  };
}

// @intent Load component .env.{env} into a Map (key=value, no SECRET__ prefix handling here)
export async function loadComponentEnvFile(componentDir: string, env: string): Promise<Map<string, string>> {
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
}

// @intent Get config value from another env (component .env or project config) for copy-from hint
export async function getConfigValueFromEnv(
  componentDir: string,
  fromEnv: string,
  name: string,
  projectConfig: Record<string, Record<string, string> | undefined>,
): Promise<string | undefined> {
  const envVars = await loadComponentEnvFile(componentDir, fromEnv);
  const fromEnvVars = envVars.get(name);
  if (fromEnvVars !== undefined && fromEnvVars !== '') return fromEnvVars;
  const fromProject =
    getProjectConfigValue(projectConfig, fromEnv, name) ??
    getProjectConfigValue(projectConfig, 'default', name);
  return fromProject ?? undefined;
}

// @intent Write component .env.{env} from a Map (overwrites file; used by setup for user-provided config)
async function saveComponentEnvFile(
  componentDir: string,
  env: string,
  vars: Map<string, string>,
): Promise<void> {
  const envPath = path.join(componentDir, `.env.${env}`);
  const lines = [
    `# Generated by config-thonnas (config setup)`,
    `# Component env: ${env}`,
    '',
    ...Array.from(vars.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`),
  ];
  await fs.mkdir(componentDir, { recursive: true });
  await fs.writeFile(envPath, lines.join('\n') + '\n', 'utf8');
}

function cloneToNames(cloneTo: string | string[] | undefined): string[] {
  if (!cloneTo) return [];
  return Array.isArray(cloneTo) ? cloneTo.filter(Boolean) : [cloneTo];
}

// @intent Mirror stored secrets into .env so cicd after-scripts can sync without AWS SM
async function writeSecretToComponentEnvFile(
  registry: SecretProviderRegistry,
  componentDir: string | undefined,
  env: string,
  secretName: string,
  value: string,
  cloneTo?: string | string[],
): Promise<void> {
  if (!componentDir) return;
  // @intent Phase 4 (AC-7.2): with a secure store the value lives only there; infra-docker injects it on start
  if (await registry.keepsSecretsOutOfFiles(env)) return;
  const vars = await loadComponentEnvFile(componentDir, env);
  vars.set(`SECRET__${secretName}`, value);
  for (const extra of cloneToNames(cloneTo)) {
    vars.set(extra, value);
  }
  await saveComponentEnvFile(componentDir, env, vars);
}

// @intent Prompt for missing user-provided secrets and config; persist secrets via providers, config to .env
export const handleSetup = async (context: ConfigHandlerContext = {}): Promise<ConfigHandlerResult> => {
  const projectRoot = await resolveProjectRoot(context.projectRoot ?? process.cwd());
  setRequestProjectRoot(projectRoot);
  try {
    const result = await handleSetupImpl(context, projectRoot);
    for (const env of context.environments?.length ? context.environments : ['development']) {
      await warnPlaintextSecrets({ projectRoot, env });
    }
    return result;
  } finally {
    setRequestProjectRoot(undefined);
  }
};

async function handleSetupImpl(
  context: ConfigHandlerContext,
  projectRoot: string,
): Promise<ConfigHandlerResult> {
  const environments = context.environments?.length ? context.environments : ['development'];
  const secretProviderRegistry = await SecretProviderRegistry.create(projectRoot);
  const { aggregated, registry } = await loadAggregatedMetadata(projectRoot);
  const inputValues = await loadInputValues(projectRoot, context.inputFile);
  const providedPrompt = context.prompt as PromptHandler | undefined;
  const promptFn: PromptHandler | undefined = providedPrompt ?? (context.nonInteractive ? undefined : createPrompt());
  const closePrompt = promptFn?.close?.bind(promptFn);
  const scriptLookupCache = new ScriptLookupCache();
  let secretsUpdated = 0;
  let configUpdated = 0;
  let projectConfig = await loadProjectConfig(projectRoot);
  let projectConfigDirty = false;

  // @intent Config values are re-saved through this when the user retries after a failed verify (AC-3.3)
  const makeConfigStore =
    (componentDir: string, env: string, name: string) =>
    async (value: string): Promise<void> => {
      const vars = await loadComponentEnvFile(componentDir, env);
      vars.set(name, value);
      await saveComponentEnvFile(componentDir, env, vars);
      const targetKey = env === 'development' && !projectConfig[env] ? 'default' : env;
      if (!projectConfig[targetKey]) {
        projectConfig = { ...projectConfig, [targetKey]: {} };
      }
      (projectConfig[targetKey] as Record<string, string>)[name] = value;
      projectConfigDirty = true;
    };

  for (const env of environments) {
    const tracked: TrackedValue[] = [];
    for (const [componentInstanceKey, exports] of aggregated.secretExports.entries()) {
      const aggregate = aggregated.components.get(componentInstanceKey);
      const componentLabel = aggregate?.componentAlias ?? aggregate?.componentKey ?? componentInstanceKey;
      const componentKey = aggregate?.componentKey ?? componentInstanceKey;
      if (shouldSkipComponentForSetup(context, componentKey, env, registry)) {
        continue;
      }
      for (const [secretName, exportEntry] of exports.entries()) {
        if (!needsSetupInput(exportEntry.sourceType)) {
          continue;
        }
        const existing = await secretProviderRegistry.resolve({
          componentKey: aggregate?.componentKey ?? componentInstanceKey,
          componentAlias: aggregate?.componentAlias,
          componentInstanceKey,
          secretName,
          env,
        });
        // @intent Resolve value for this env (existing/default/script/copyFrom/prompt); always sync to this env's provider
        const secretDefault = getEffectiveDefault(exportEntry, env);
        let value =
          existing?.trim() ??
          (secretDefault !== undefined && secretDefault !== null ? String(secretDefault) : undefined);
        const entriesForDir = registry.getByKey(aggregate?.componentKey ?? componentInstanceKey);
        const componentDir = entriesForDir[0]?.directory;
        if (!value) {
          value = lookupFromScriptIfConfigured(
            exportEntry.sourceType,
            secretName,
            env,
            componentDir,
            projectRoot,
            scriptLookupCache,
          );
        }
        if (!value) {
          let copyFromHint: CopyFromHint | undefined;
          for (const fromEnv of getCopyFromEnvs(env)) {
            const fromValue = await secretProviderRegistry.resolve({
              componentKey: aggregate?.componentKey ?? componentInstanceKey,
              componentAlias: aggregate?.componentAlias,
              componentInstanceKey,
              secretName,
              env: fromEnv,
            });
            if (fromValue?.trim()) {
              copyFromHint = { env: fromEnv, value: fromValue };
              break;
            }
          }
          value =
            readInputValue(inputValues, env, componentInstanceKey, secretName) ??
            (context.nonInteractive && !isSecretEntryRequired(exportEntry.required)
              ? undefined
              : await maybePrompt(
                  promptFn,
                  context.nonInteractive,
                  componentLabel,
                  secretName,
                  env,
                  copyFromHint,
                  await buildGuideHint(exportEntry, componentDir),
                ));
        }
        value = value?.trim();
        if (!value) {
          if (!isSecretEntryRequired(exportEntry.required)) {
            warnSkippingOptionalSecret(
              componentLabel,
              secretName,
              env,
              'optional secret with no value (device login or env bootstrap is fine)',
            );
            continue;
          }
          throw new Error(
            withGuideSuffix(
              `Secret "${secretName}" for component "${componentLabel}" in environment "${env}" is required but no value was provided.`,
              await buildGuideHint(exportEntry, componentDir),
            ),
          );
        }
        await secretProviderRegistry.store({
          componentKey: aggregate?.componentKey ?? componentInstanceKey,
          componentAlias: aggregate?.componentAlias,
          componentInstanceKey,
          secretName,
          env,
          value,
        });
        await writeSecretToComponentEnvFile(
          secretProviderRegistry,
          componentDir,
          env,
          secretName,
          value,
          exportEntry.cloneTo,
        );
        secretsUpdated += 1;
        tracked.push({
          instanceKey: componentInstanceKey,
          name: secretName,
          kind: 'secret',
          scope: componentLabel,
          packageDir: exportEntry.packageDir ?? componentDir ?? projectRoot,
          verify: exportEntry.verify,
          value,
          entered: !existing?.trim(),
          store: async (next) => {
            await secretProviderRegistry.store({
              componentKey: aggregate?.componentKey ?? componentInstanceKey,
              componentAlias: aggregate?.componentAlias,
              componentInstanceKey,
              secretName,
              env,
              value: next,
            });
            await writeSecretToComponentEnvFile(secretProviderRegistry, componentDir, env, secretName, next, exportEntry.cloneTo);
          },
        });
      }
    }

    // @intent Prompt for user-provided secret internal; persist via secret providers
    for (const [componentInstanceKey, aggregate] of aggregated.components.entries()) {
      if (shouldSkipComponentForSetup(context, aggregate.componentKey, env, registry)) {
        continue;
      }
      const entries = registry.getByKey(aggregate.componentKey);
      const componentDir = entries[0]?.directory;
      for (const entry of aggregate.secretInternal ?? []) {
        if (!needsSetupInput(entry.sourceType)) continue;
        const existing = await secretProviderRegistry.resolve({
          componentKey: aggregate.componentKey,
          componentAlias: aggregate.componentAlias,
          componentInstanceKey,
          secretName: entry.name,
          env,
          componentDir,
        });
        // @intent Resolve value for this env (existing/copyFrom/prompt); always sync to this env's provider (store uses current env only; copyFrom is the only cross-env source)
        let value = existing?.trim();
        if (!value) {
          value = lookupFromScriptIfConfigured(
            entry.sourceType,
            entry.name,
            env,
            componentDir,
            projectRoot,
            scriptLookupCache,
          );
        }
        if (!value) {
          const componentLabel = aggregate.componentAlias ?? aggregate.componentKey;
          let copyFromHint: CopyFromHint | undefined;
          const entriesForDir = registry.getByKey(aggregate.componentKey);
          const componentDirForSecret = entriesForDir[0]?.directory;
          for (const fromEnv of getCopyFromEnvs(env)) {
            const fromValue = await secretProviderRegistry.resolve({
              componentKey: aggregate.componentKey,
              componentAlias: aggregate.componentAlias,
              componentInstanceKey,
              secretName: entry.name,
              env: fromEnv,
              componentDir: componentDirForSecret,
            });
            if (fromValue?.trim()) {
              copyFromHint = { env: fromEnv, value: fromValue };
              break;
            }
          }
          value =
            readInputValue(inputValues, env, componentInstanceKey, entry.name) ??
            (context.nonInteractive && !isSecretEntryRequired(entry.required)
              ? undefined
              : await maybePrompt(
                  promptFn,
                  context.nonInteractive,
                  aggregate.componentAlias ?? aggregate.componentKey,
                  entry.name,
                  env,
                  copyFromHint,
                  await buildGuideHint(entry, componentDirForSecret ?? componentDir),
                ));
        }
        value = value?.trim();
        if (!value) {
          if (!isSecretEntryRequired(entry.required)) {
            warnSkippingOptionalSecret(
              aggregate.componentAlias ?? aggregate.componentKey,
              entry.name,
              env,
              'optional secret with no value (device login or env bootstrap is fine)',
            );
            continue;
          }
          throw new Error(
            withGuideSuffix(
              `Secret "${entry.name}" for component "${aggregate.componentAlias ?? aggregate.componentKey}" in environment "${env}" is required but no value was provided.`,
              await buildGuideHint(entry, componentDir),
            ),
          );
        }
        await secretProviderRegistry.store({
          componentKey: aggregate.componentKey,
          componentAlias: aggregate.componentAlias,
          componentInstanceKey,
          secretName: entry.name,
          env,
          value,
          componentDir,
        });
        await writeSecretToComponentEnvFile(secretProviderRegistry, componentDir, env, entry.name, value, entry.cloneTo);
        secretsUpdated += 1;
        tracked.push({
          instanceKey: componentInstanceKey,
          name: entry.name,
          kind: 'secret',
          scope: aggregate.componentAlias ?? aggregate.componentKey,
          packageDir: entry.packageDir ?? componentDir ?? projectRoot,
          verify: entry.verify,
          value,
          entered: !existing?.trim(),
          store: async (next) => {
            await secretProviderRegistry.store({
              componentKey: aggregate.componentKey,
              componentAlias: aggregate.componentAlias,
              componentInstanceKey,
              secretName: entry.name,
              env,
              value: next,
              componentDir,
            });
            await writeSecretToComponentEnvFile(secretProviderRegistry, componentDir, env, entry.name, next, entry.cloneTo);
          },
        });
      }
    }

    // @intent Prompt for user-provided config; persist to BOTH project/config.json (committable) AND component .env
    for (const [componentInstanceKey, aggregate] of aggregated.components.entries()) {
      const componentKey = aggregate.componentKey;
      if (shouldSkipComponentForSetup(context, componentKey, env, registry)) {
        continue;
      }
      const componentLabel = aggregate.componentAlias ?? componentKey;
      const entries = registry.getByKey(componentKey);
      const componentDir = entries[0]?.directory;
      if (!componentDir) continue;

      const envVars = await loadComponentEnvFile(componentDir, env);
      let dirty = false;

      // User-provided config exports; write to both project/config.json and .env
      // @intent Only skip prompt when current env has a value; if only "default" has it, still prompt (Enter = use default)
      const exports = aggregated.configExports.get(componentInstanceKey);
      if (exports) {
        for (const [exportName, exportEntry] of exports.entries()) {
          if (exportEntry.sourceType !== 'user-provided') continue;
          const existingEnv = envVars.get(exportName);
          const existingInEnv =
            existingEnv ?? getProjectConfigValueEnvOnly(projectConfig, env, exportName);
          if (existingInEnv) {
            envVars.set(exportName, existingInEnv);
            dirty = true;
            tracked.push({
          instanceKey: componentInstanceKey,
              name: exportName,
              kind: 'config',
              scope: componentLabel,
              packageDir: exportEntry.packageDir ?? componentDir,
              verify: exportEntry.verify,
              value: existingInEnv,
              entered: false,
              store: makeConfigStore(componentDir, env, exportName),
            });
            continue;
          }
          const fromInput = readInputValue(inputValues, env, componentInstanceKey, exportName);
          const exportDefault = getEffectiveDefault(exportEntry, env);
          const schemaDefault =
            exportDefault !== undefined && exportDefault !== null ? String(exportDefault) : undefined;
          const defaultFromConfig =
            getProjectConfigValue(projectConfig, 'default', exportName) ?? schemaDefault;
          let value = fromInput?.trim() ?? schemaDefault;
          // @intent Optional user-provided config: an empty default still prompts interactively; non-interactive skips it
          const optionalEntry = exportEntry.required === false;
          if (optionalEntry && fromInput === undefined && (value === undefined || value === '') && (context.nonInteractive || !promptFn)) {
            value = '';
          } else if (value === undefined || (optionalEntry && fromInput === undefined && value === '')) {
            let configCopyFromHint: CopyFromHint | undefined;
            if (!defaultFromConfig) {
              for (const fromEnv of getCopyFromEnvs(env)) {
                const fromValue = await getConfigValueFromEnv(
                  componentDir,
                  fromEnv,
                  exportName,
                  projectConfig,
                );
                if (fromValue?.trim()) {
                  configCopyFromHint = { env: fromEnv, value: fromValue };
                  break;
                }
              }
            }
            value = await maybePromptConfig(
              promptFn,
              context.nonInteractive,
              componentLabel,
              exportName,
              env,
              defaultFromConfig,
              configCopyFromHint,
              await buildGuideHint(exportEntry, componentDir),
            );
            value = value?.trim();
          }
          if (value !== undefined && value !== '') {
            envVars.set(exportName, value);
            dirty = true;
            const targetKey = env === 'development' && !projectConfig[env] ? 'default' : env;
            if (!projectConfig[targetKey]) {
              projectConfig = { ...projectConfig, [targetKey]: {} };
            }
            (projectConfig[targetKey] as Record<string, string>)[exportName] = value;
            projectConfigDirty = true;
            tracked.push({
          instanceKey: componentInstanceKey,
              name: exportName,
              kind: 'config',
              scope: componentLabel,
              packageDir: exportEntry.packageDir ?? componentDir,
              verify: exportEntry.verify,
              value,
              entered: true,
              store: makeConfigStore(componentDir, env, exportName),
            });
          }
        }
      }

      // User-provided internal env vars; write to both project/config.json and .env
      // @intent Only skip prompt when current env has a value; if only "default" has it, still prompt (Enter = use default)
      for (const entry of aggregate.configInternal ?? []) {
        if (entry.sourceType !== 'user-provided') continue;
        const existingEnv = envVars.get(entry.name);
        const existingInEnv =
          existingEnv ?? getProjectConfigValueEnvOnly(projectConfig, env, entry.name);
        if (existingInEnv) {
          envVars.set(entry.name, existingInEnv);
          dirty = true;
          tracked.push({
          instanceKey: componentInstanceKey,
            name: entry.name,
            kind: 'config',
            scope: componentLabel,
            packageDir: entry.packageDir ?? componentDir,
            verify: entry.verify,
            value: existingInEnv,
            entered: false,
            store: makeConfigStore(componentDir, env, entry.name),
          });
          continue;
        }
        const fromInput = readInputValue(inputValues, env, componentInstanceKey, entry.name);
        const internalDefault = getEffectiveDefault(entry, env);
        const schemaDefault =
          internalDefault !== undefined && internalDefault !== null ? String(internalDefault) : undefined;
        const defaultFromConfig =
          getProjectConfigValue(projectConfig, 'default', entry.name) ?? schemaDefault;
        let value = fromInput?.trim() ?? schemaDefault;
        // @intent Optional user-provided config: an empty default still prompts interactively; non-interactive skips it
        const optionalEntry = entry.required === false;
        if (optionalEntry && fromInput === undefined && (value === undefined || value === '') && (context.nonInteractive || !promptFn)) {
          value = '';
        } else if (value === undefined || (optionalEntry && fromInput === undefined && value === '')) {
          let configCopyFromHint: CopyFromHint | undefined;
          if (!defaultFromConfig) {
            for (const fromEnv of getCopyFromEnvs(env)) {
              const fromValue = await getConfigValueFromEnv(
                componentDir,
                fromEnv,
                entry.name,
                projectConfig,
              );
              if (fromValue?.trim()) {
                configCopyFromHint = { env: fromEnv, value: fromValue };
                break;
              }
            }
          }
          value = await maybePromptConfig(
            promptFn,
            context.nonInteractive,
            componentLabel,
            entry.name,
            env,
            defaultFromConfig,
            configCopyFromHint,
            await buildGuideHint(entry, componentDir),
          );
          value = value?.trim();
        }
        if (value !== undefined && value !== '') {
          envVars.set(entry.name, value);
          dirty = true;
          const targetKey = env === 'development' && !projectConfig[env] ? 'default' : env;
          if (!projectConfig[targetKey]) {
            projectConfig = { ...projectConfig, [targetKey]: {} };
          }
          (projectConfig[targetKey] as Record<string, string>)[entry.name] = value;
          projectConfigDirty = true;
          tracked.push({
          instanceKey: componentInstanceKey,
            name: entry.name,
            kind: 'config',
            scope: componentLabel,
            packageDir: entry.packageDir ?? componentDir,
            verify: entry.verify,
            value,
            entered: true,
            store: makeConfigStore(componentDir, env, entry.name),
          });
        }
      }

      if (dirty) {
        await saveComponentEnvFile(componentDir, env, envVars);
        configUpdated += 1;
      }
    }

    // @intent AC-3.3: offer verify for values entered in this run; a failure never discards the stored value
    await verifyEnteredValues(tracked, {
      env,
      projectRoot,
      prompt: promptFn,
      nonInteractive: context.nonInteractive,
      promptIsTerminal: !providedPrompt,
    });
  }

  if (projectConfigDirty) {
    await saveProjectConfig(projectRoot, projectConfig);
    configUpdated += 1;
  }

  if (closePrompt) {
    closePrompt();
  }

  // @intent Run resolve by default so .env files are fully populated (generated + user-provided)
  if (!context.skipResolve) {
    const defaultOutputBase = path.join(projectRoot, 'project', 'generated', 'config');
    await resolveProject({
      rootDir: projectRoot,
      environments,
      outputDir: context.outputDir ?? defaultOutputBase,
      infraKey: context.infraKey,
      skipInfraDerivations: context.skipInfraDerivations,
      strict: context.strict !== false,
    });
  }

  // @intent Run config.setup.after scripts once per env after prompts and resolve
  for (const env of environments) {
    await runConfigSetupAfterScripts(projectRoot, env, { ni: Boolean(context.nonInteractive) });
  }

  const total = secretsUpdated + configUpdated;
  if (total === 0) {
    return {
      success: true,
      message: 'No secrets or config required input. All user-provided values already exist.',
    };
  }

  const parts: string[] = [];
  if (secretsUpdated > 0) {
    parts.push(`${secretsUpdated} secret${secretsUpdated === 1 ? '' : 's'}`);
  }
  if (configUpdated > 0) {
    parts.push(`config for ${configUpdated} component${configUpdated === 1 ? '' : 's'}`);
  }
  return {
    success: true,
    message: `Stored ${parts.join(', ')} across ${environments.length} environment${environments.length === 1 ? '' : 's'}.`,
  };
}

const loadInputValues = async (projectRoot: string, inputFile?: string): Promise<InputValueMap> => {
  if (!inputFile) {
    return {};
  }
  const absolutePath = path.isAbsolute(inputFile) ? inputFile : path.join(projectRoot, inputFile);
  const raw = await fs.readFile(absolutePath, 'utf-8');
  const parsed = JSON.parse(raw);
  return parsed as InputValueMap;
};

const readInputValue = (
  map: InputValueMap,
  env: string,
  componentInstanceKey: string,
  secretName: string,
): string | undefined => map?.[env]?.[componentInstanceKey]?.[secretName];

// @intent Env order for "copy from" when user presses Enter with blank (beta -> development, production -> beta then development)
const ENV_ORDER = ['development', 'beta', 'production'];

export function isSecretEntryRequired(required: boolean | undefined): boolean {
  return required !== false;
}

// @intent Run script-or-user-provided lookup; missing keys fall through to prompt
function lookupFromScriptIfConfigured(
  sourceType: SourceTypeSpec | undefined,
  secretName: string,
  env: string,
  componentDir: string | undefined,
  projectRoot: string,
  cache: ScriptLookupCache,
): string | undefined {
  const spec = scriptOrUserProvidedSpec(sourceType);
  if (!spec) return undefined;
  return lookupScriptSecretValue({ spec, secretName, env, componentDir, projectRoot, cache });
}

export function shouldSkipComponentForSetup(
  context: ConfigHandlerContext,
  componentKey: string,
  env?: string,
  registry?: { getByKey: (key: string) => Array<{ envScopes?: string[] }> },
): boolean {
  if (context.componentFilter && componentKey !== context.componentFilter) {
    return true;
  }
  if (env && registry) {
    const meta = registry.getByKey(componentKey)[0];
    if (meta?.envScopes?.length && !meta.envScopes.includes(env)) {
      return true;
    }
  }
  return false;
}

function warnSkippingOptionalSecret(
  componentLabel: string,
  secretName: string,
  env: string,
  reason: string,
): void {
  Logger.warn(
    `Skipping secret ${componentLabel}.${secretName} [env ${env}]: ${reason}`,
  );
}

function getCopyFromEnvs(currentEnv: string): string[] {
  const idx = ENV_ORDER.indexOf(currentEnv);
  if (idx <= 0) return [];
  return ENV_ORDER.slice(0, idx).reverse();
}

export const createPrompt = (): PromptHandler => {
  const rl = readline.createInterface({
    input,
    output,
    terminal: true,
  });
  const promptFn = (async (message: string) => rl.question(message)) as PromptHandler;
  promptFn.close = () => rl.close();
  return promptFn;
};

export interface CopyFromHint {
  env: string;
  value: string;
}

// @intent Guide info shown before prompting for a user-provided value (FEAT-018)
export interface GuideHint {
  relPath: string;
  summary: string;
  absPath: string;
}

// @intent Build a guide hint for an entry when it declares a safe, readable guide path
const buildGuideHint = async (
  entry: { guide?: unknown; packageDir?: string },
  fallbackDir: string | undefined,
): Promise<GuideHint | undefined> => {
  // @intent Module-owned entries carry their own package directory; guides resolve against it, not the host component
  const packageDir = entry.packageDir ?? fallbackDir;
  if (typeof entry.guide !== 'string' || !packageDir) return undefined;
  const absPath = await resolveInsidePackage(packageDir, entry.guide);
  if (!absPath) return undefined;
  // @intent Skip the hint when the file is not readable here (e.g. module-owned entries), never point at a missing guide
  const readable = await fs.stat(absPath).then((st) => st.isFile(), () => false);
  if (!readable) return undefined;
  return { relPath: entry.guide, absPath, summary: await readGuideSummary(absPath) };
};

// @intent Append the guide pointer to a missing-value error message; unchanged when no guide
const withGuideSuffix = (message: string, guide?: GuideHint): string =>
  guide ? `${message} See guide: ${guide.relPath}` : message;

// @intent Print the guide hint, and on input 'g' print the guide then ask again
const promptWithGuide = async (
  promptFn: PromptHandler,
  promptText: string,
  guide?: GuideHint,
): Promise<string> => {
  if (!guide) return promptFn(promptText);
  const summary = guide.summary ? ` — ${guide.summary}` : '';
  console.log(`Guide: ${guide.relPath}${summary}  (type g to print the guide)`);
  for (;;) {
    const raw = await promptFn(promptText);
    if (raw.trim().toLowerCase() !== 'g') return raw;
    try {
      console.log(await fs.readFile(guide.absPath, 'utf-8'));
    } catch {
      console.log(`Could not read guide: ${guide.relPath}`);
    }
  }
};

const maybePrompt = async (
  promptFn: PromptHandler | undefined,
  nonInteractive: boolean | undefined,
  componentLabel: string,
  secretName: string,
  env: string,
  copyFromHint?: CopyFromHint,
  guide?: GuideHint,
): Promise<string> => {
  if (!promptFn) {
    if (nonInteractive) {
      throw new Error(
        withGuideSuffix(
          `Secret "${secretName}" for component "${componentLabel}" in environment "${env}" is missing. ` +
            'Re-run without --non-interactive or provide an input file.',
          guide,
        ),
      );
    }
    throw new Error('Prompt function not available.');
  }
  const suffix = copyFromHint
    ? ` (or press Enter to copy from ${copyFromHint.env})`
    : '';
  const raw = await promptWithGuide(
    promptFn,
    `Enter value for ${componentLabel}.${secretName} [env ${env}]${suffix}: `,
    guide,
  );
  if (raw.trim() === '' && copyFromHint?.value) {
    return copyFromHint.value;
  }
  return raw;
};

const maybePromptConfig = async (
  promptFn: PromptHandler | undefined,
  nonInteractive: boolean | undefined,
  componentLabel: string,
  exportName: string,
  env: string,
  defaultFromConfig?: string,
  copyFromHint?: CopyFromHint,
  guide?: GuideHint,
): Promise<string> => {
  if (!promptFn) {
    if (nonInteractive) {
      throw new Error(
        withGuideSuffix(
          `Config "${exportName}" for component "${componentLabel}" in environment "${env}" is missing. ` +
            'Re-run without --non-interactive or provide an input file.',
          guide,
        ),
      );
    }
    throw new Error('Prompt function not available.');
  }
  const suffix = defaultFromConfig
    ? ' (or press Enter to use default)'
    : copyFromHint
      ? ` (or press Enter to copy from ${copyFromHint.env})`
      : '';
  const raw = await promptWithGuide(
    promptFn,
    `Enter value for ${componentLabel}.${exportName} [env ${env}]${suffix}: `,
    guide,
  );
  if (raw.trim() === '') {
    if (defaultFromConfig) return defaultFromConfig;
    if (copyFromHint?.value) return copyFromHint.value;
  }
  return raw;
};

// @intent Backup schema for config restore. projectConfig holds both user-provided and generated values.
export interface ConfigBackupData {
  schemaVersion: string;
  env: string;
  createdAt: string;
  projectConfig: Record<string, Record<string, string> | undefined>;
  componentEnv: Record<string, Record<string, string>>;
  secrets: Array<{ componentKey: string; componentInstanceKey: string; secretName: string; value: string }>;
}

const THONNAS_DIR = '.thonnas';
const CONFIG_BACKUP_PREFIX = 'config-backup';

// @intent Delete all config and secrets for env: .env files, project config, secrets via providers
export const handleReset = async (context: ConfigHandlerContext = {}): Promise<ConfigHandlerResult> => {
  const projectRoot = await resolveProjectRoot(context.projectRoot ?? process.cwd());
  setRequestProjectRoot(projectRoot);
  try {
    return await handleResetImpl(projectRoot, context.environments?.length ? context.environments : ['development']);
  } finally {
    setRequestProjectRoot(undefined);
  }
};

async function handleResetImpl(projectRoot: string, environments: string[]): Promise<ConfigHandlerResult> {
  const secretProviderRegistry = await SecretProviderRegistry.create(projectRoot);
  const { aggregated, registry } = await loadAggregatedMetadata(projectRoot);

  for (const env of environments) {
    // Blank component .env.{env} files (keeps files so docker compose can parse; avoids env_file missing errors)
    for (const meta of registry.list()) {
      const envPath = path.join(meta.directory, `.env.${env}`);
      await fs.writeFile(envPath, '', 'utf-8');
    }

    // Delete project/config.json
    const projectConfigPath = path.join(projectRoot, 'project', 'config.json');
    if (await pathExists(projectConfigPath)) {
      await fs.unlink(projectConfigPath);
    }

    // Collect and delete secrets via providers
    const secretRequests: Array<{ componentKey: string; componentInstanceKey: string; secretName: string; env: string }> = [];
    for (const [componentInstanceKey, exports] of aggregated.secretExports.entries()) {
      const aggregate = aggregated.components.get(componentInstanceKey);
      const componentKey = aggregate?.componentKey ?? componentInstanceKey;
      for (const secretName of exports.keys()) {
        secretRequests.push({ componentKey, componentInstanceKey, secretName, env });
      }
    }
    for (const [componentInstanceKey, aggregate] of aggregated.components.entries()) {
      for (const entry of aggregate.secretInternal ?? []) {
        secretRequests.push({
          componentKey: aggregate.componentKey,
          componentInstanceKey,
          secretName: entry.name,
          env,
        });
      }
    }
    await secretProviderRegistry.deleteSecrets(secretRequests);
  }

  const message = [
    `Reset config and secrets for environment(s) ${environments.join(', ')}.`,
    '',
    'Note: Docker volumes initialized with generated credentials will no longer match. Run `docker compose down -v` to remove them, then `thonnas config resolve` and `docker compose up` to start fresh.',
  ].join('\n');

  return { success: true, message };
}

// @intent Backup config and secrets to .thonnas/config-backup.{env}.json (git-ignored)
export const handleBackup = async (context: ConfigHandlerContext = {}): Promise<ConfigHandlerResult> => {
  const projectRoot = await resolveProjectRoot(context.projectRoot ?? process.cwd());
  setRequestProjectRoot(projectRoot);
  try {
    return await handleBackupImpl(projectRoot, context.environments?.length ? context.environments : ['development']);
  } finally {
    setRequestProjectRoot(undefined);
  }
};

async function handleBackupImpl(projectRoot: string, environments: string[]): Promise<ConfigHandlerResult> {
  const secretProviderRegistry = await SecretProviderRegistry.create(projectRoot);
  const { aggregated, registry } = await loadAggregatedMetadata(projectRoot);
  const thonnasDir = path.join(projectRoot, THONNAS_DIR);
  const saved: string[] = [];

  for (const env of environments) {
    const projectConfig = await loadProjectConfig(projectRoot);

    const componentEnv: Record<string, Record<string, string>> = {};
    for (const meta of registry.list()) {
      const vars = await loadComponentEnvFile(meta.directory, env);
      if (vars.size > 0) {
        componentEnv[meta.key] = Object.fromEntries(vars);
      }
    }

    const secrets: ConfigBackupData['secrets'] = [];
    for (const [componentInstanceKey, exports] of aggregated.secretExports.entries()) {
      const aggregate = aggregated.components.get(componentInstanceKey);
      const entries = aggregate ? registry.getByKey(aggregate.componentKey) : [];
      const componentDir = entries[0]?.directory;
      const componentKey = aggregate?.componentKey ?? componentInstanceKey;
      for (const [secretName] of exports.entries()) {
        const value = await secretProviderRegistry.resolve({
          componentKey,
          componentInstanceKey,
          secretName,
          env,
          componentDir,
        });
        if (value) {
          secrets.push({ componentKey, componentInstanceKey, secretName, value });
        }
      }
    }
    for (const [componentInstanceKey, aggregate] of aggregated.components.entries()) {
      const entries = registry.getByKey(aggregate.componentKey);
      const componentDir = entries[0]?.directory;
      for (const entry of aggregate.secretInternal ?? []) {
        const value = await secretProviderRegistry.resolve({
          componentKey: aggregate.componentKey,
          componentInstanceKey,
          secretName: entry.name,
          env,
          componentDir,
        });
        if (value) {
          secrets.push({
            componentKey: aggregate.componentKey,
            componentInstanceKey,
            secretName: entry.name,
            value,
          });
        }
      }
    }

    const backup: ConfigBackupData = {
      schemaVersion: '1.0',
      env,
      createdAt: new Date().toISOString(),
      projectConfig,
      componentEnv,
      secrets,
    };

    await fs.mkdir(thonnasDir, { recursive: true });
    const backupPath = path.join(thonnasDir, `${CONFIG_BACKUP_PREFIX}.${env}.json`);
    await fs.writeFile(backupPath, JSON.stringify(backup, null, 2), 'utf-8');
    saved.push(backupPath);
  }

  return {
    success: true,
    message: `Backup saved to ${saved.join(', ')}.`,
    data: { paths: saved },
  }
}

// @intent Restore config and secrets from .thonnas/config-backup.{env}.json
export const handleRestore = async (context: ConfigHandlerContext = {}): Promise<ConfigHandlerResult> => {
  const projectRoot = await resolveProjectRoot(context.projectRoot ?? process.cwd());
  setRequestProjectRoot(projectRoot);
  try {
    return await handleRestoreImpl(projectRoot, context.environments?.length ? context.environments : ['development']);
  } finally {
    setRequestProjectRoot(undefined);
  }
};

async function handleRestoreImpl(projectRoot: string, environments: string[]): Promise<ConfigHandlerResult> {
  const secretProviderRegistry = await SecretProviderRegistry.create(projectRoot);
  const { registry } = await loadAggregatedMetadata(projectRoot);
  const thonnasDir = path.join(projectRoot, THONNAS_DIR);

  const restored: string[] = [];

  for (const env of environments) {
    const backupPath = path.join(thonnasDir, `${CONFIG_BACKUP_PREFIX}.${env}.json`);
    if (!(await pathExists(backupPath))) {
      throw new Error(`No backup found for env "${env}" at ${backupPath}. Run \`thonnas config backup --env ${env}\` first.`);
    }

    const raw = await fs.readFile(backupPath, 'utf-8');
    const backup = JSON.parse(raw) as ConfigBackupData;
    if (backup.env !== env) {
      throw new Error(`Backup file env "${backup.env}" does not match requested env "${env}".`);
    }

    await saveProjectConfig(projectRoot, backup.projectConfig);

    for (const [componentKey, vars] of Object.entries(backup.componentEnv ?? {})) {
      const entries = registry.getByKey(componentKey);
      const componentDir = entries[0]?.directory;
      if (componentDir) {
        const varsMap = new Map<string, string>(Object.entries(vars));
        await saveComponentEnvFile(componentDir, env, varsMap);
      }
    }

    for (const s of backup.secrets ?? []) {
      await secretProviderRegistry.store({
        componentKey: s.componentKey,
        componentInstanceKey: s.componentInstanceKey,
        secretName: s.secretName,
        env,
        value: s.value,
      });
    }

    restored.push(backupPath);
  }

  return {
    success: true,
    message: `Restored config and secrets from ${restored.join(', ')}.`,
    data: { paths: restored },
  };
}

