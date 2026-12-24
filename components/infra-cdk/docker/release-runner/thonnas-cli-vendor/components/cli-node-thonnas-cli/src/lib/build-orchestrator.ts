/**
 * Build Orchestrator — script-driven monorepo build execution
 *
 * Discovers libs, components and modules that have scripts/build.<env>.sh or scripts/build.sh,
 * orders them, and runs each script on the host (no Docker).
 * Also supports producing a distributable CLI tarball (thonnas-cli-{version}.tar.gz).
 */

import { exec, execFile, execSync, spawn } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
import * as fs from 'fs-extra';
import * as tar from 'tar';
import { discoverComponents, discoverModules, discoverLibs, DiscoveredComponent, DiscoveredModule, shouldSkipByPatterns } from './discovery';
import { Logger } from './logger';
import { PackageParser } from './package-parser';
import { mergeThonnasScriptChildEnv } from './thonnas-script-env';

const execAsync = promisify(exec);
const execFileAsync = promisify(execFile);

/** CLI component key used for dist tarball production */
export const CLI_COMPONENT_KEY = 'cli-node-thonnas-cli';

const ROOT_PACKAGE = 'thonnas-package.json';

/**
 * Component types treated as tooling (build first): pm, architecture, cli, dbmigrate, config.
 * Future: could be driven by component type specs with tags (tooling, infra, db, service, ai).
 */
const TOOLING_TYPES = ['project-management', 'architecture', 'cli', 'dbmigrate', 'config'];

/** Build order tiers: 0 tooling, 1 ai-*, 2 infra, 3 db*, 4 rest (then dependency order / alpha) */
const TIER_TOOLING = 0;
const TIER_AI = 1;
const TIER_INFRA = 2;
const TIER_DB = 3;
const TIER_REST = 4;

/**
 * Derive component key from root dependency package name (e.g. @thonnas/infra-docker -> infra-docker)
 * @intent Map root dependency keys to component keys for build order
 */
function dependencyNameToComponentKey(name: string): string {
  if (name.startsWith('@thonnas/')) return name.slice('@thonnas/'.length);
  return name;
}

/**
 * Read root thonnas-package.json and return component keys in dependency order when present
 * @intent Use root dependency order for reproducible build sequencing
 */
export async function getRootDependencyOrder(projectRoot: string): Promise<string[] | null> {
  const rootPath = path.join(projectRoot, ROOT_PACKAGE);
  try {
    const raw = await fs.readJson(rootPath, { throws: false });
    if (!raw || typeof raw !== 'object') return null;
    const deps = raw.dependencies;
    if (!deps || typeof deps !== 'object') return null;
    return Object.keys(deps).map(dependencyNameToComponentKey);
  } catch {
    return null;
  }
}

export interface BuildResult {
  componentKey: string;
  moduleAlias?: string;
  status: 'success' | 'failed' | 'skipped';
  durationMs?: number;
  error?: string;
  stdout?: string;
  stderr?: string;
  path: string;
  isLib?: boolean;
}

export interface BuildReport {
  total: number;
  success: number;
  failed: number;
  skipped: number;
  durationMs: number;
  results: BuildResult[];
}

/** A single build unit: component, module, or lib that has scripts/build.<env>.sh or scripts/build.sh */
export interface BuildUnit {
  path: string;
  scriptPath: string;
  componentKey: string;
  moduleAlias?: string;
  /** From thonnas-package.json thonnas.component_type; used for tiered build order */
  componentType?: string;
  /** True when this unit is an installed lib under .thonnas/libs */
  isLib?: boolean;
}

const BUILD_SCRIPT = 'scripts/build.sh';
const SETUP_SCRIPT = 'scripts/setup.sh';
const CONFIG_SETUP_AFTER_SCRIPT = 'scripts/config.setup.after.sh';

/**
 * Resolve build script path for a directory: prefer build.<env>.sh, fall back to build.sh
 * @intent Choose build script by env (build.<env>.sh preferred when env provided)
 */
export async function getBuildScriptPath(unitPath: string, env?: string): Promise<string | null> {
  const effectiveEnv = env ?? process.env.THONNAS_ENV ?? 'development';
  const envScript = path.join(unitPath, `scripts/build.${effectiveEnv}.sh`);
  if (await fs.pathExists(envScript)) return envScript;
  const fallback = path.join(unitPath, BUILD_SCRIPT);
  if (await fs.pathExists(fallback)) return fallback;
  return null;
}

const TEST_SCRIPT = 'scripts/test.sh';

/**
 * Resolve test script path for a unit: scripts/test.<suite>.sh if suite given and present,
 * else scripts/test.sh. Unlike build's --env, there is no default suite (AC-6.2) — an omitted
 * suite skips the suite-specific check entirely rather than assuming one.
 * @intent Choose test script by suite (test.<suite>.sh preferred when suite provided)
 */
export async function getTestScriptPath(unitPath: string, suite?: string): Promise<string | null> {
  if (suite) {
    const suiteScript = path.join(unitPath, `scripts/test.${suite}.sh`);
    if (await fs.pathExists(suiteScript)) return suiteScript;
  }
  const fallback = path.join(unitPath, TEST_SCRIPT);
  if (await fs.pathExists(fallback)) return fallback;
  return null;
}

/** A single setup unit: component, module, or lib that has scripts/setup.sh or scripts/setup.<env>.sh */
export interface SetupUnit {
  path: string;
  scriptPath: string;
  componentKey: string;
  moduleAlias?: string;
  componentType?: string;
  /** True when this unit is an installed lib under .thonnas/libs */
  isLib?: boolean;
}

/**
 * Resolve setup script path for a directory: with --env use setup.<env>.sh then setup.sh; else setup.sh only
 * @intent Choose setup script by env (setup.<env>.sh preferred when env provided)
 */
export async function getSetupScriptPath(unitPath: string, env?: string): Promise<string | null> {
  if (env) {
    const envScript = path.join(unitPath, `scripts/setup.${env}.sh`);
    if (await fs.pathExists(envScript)) return envScript;
  }
  const fallback = path.join(unitPath, SETUP_SCRIPT);
  if (await fs.pathExists(fallback)) return fallback;
  return null;
}

/**
 * Resolve config.setup.after script: with --env prefer after.<env>.sh then after.sh; else after.sh only
 * @intent Choose config.setup.after script by env, matching setup.sh fallback
 */
export async function getConfigSetupAfterScriptPath(unitPath: string, env?: string): Promise<string | null> {
  if (env) {
    const envScript = path.join(unitPath, `scripts/config.setup.after.${env}.sh`);
    if (await fs.pathExists(envScript)) return envScript;
  }
  const fallback = path.join(unitPath, CONFIG_SETUP_AFTER_SCRIPT);
  if (await fs.pathExists(fallback)) return fallback;
  return null;
}

function libUnitKey(lib: { key: string; path: string }): string {
  return lib.key || path.basename(lib.path);
}

/**
 * Collect installed libs that have a matching lifecycle script, sorted by key
 * @intent Libs are support packages; include them in setup/build/after-script discovery
 */
async function collectLibScriptUnits(
  projectRoot: string,
  getScriptPath: (unitPath: string) => Promise<string | null>,
): Promise<Array<{ path: string; scriptPath: string; componentKey: string; isLib: true }>> {
  const libs = await discoverLibs(projectRoot);
  const sorted = [...libs].sort((a, b) => libUnitKey(a).localeCompare(libUnitKey(b)));
  const units: Array<{ path: string; scriptPath: string; componentKey: string; isLib: true }> = [];
  for (const lib of sorted) {
    const scriptPath = await getScriptPath(lib.path);
    if (!scriptPath) continue;
    units.push({
      path: lib.path,
      scriptPath,
      componentKey: libUnitKey(lib),
      isLib: true,
    });
  }
  return units;
}

/**
 * Discover libs, components, and modules that have config.setup.after scripts
 * @intent Same discovery set as thonnas setup; missing after-scripts are omitted
 */
export async function discoverConfigSetupAfterUnits(projectRoot: string, env?: string): Promise<SetupUnit[]> {
  const units: SetupUnit[] = await collectLibScriptUnits(projectRoot, (unitPath) =>
    getConfigSetupAfterScriptPath(unitPath, env),
  );
  const components = await discoverComponents(projectRoot);

  for (const comp of components) {
    const componentKey = path.basename(comp.path);
    const componentType = (comp.package as { thonnas?: { component_type?: string } })?.thonnas?.component_type ?? '';
    const scriptPath = await getConfigSetupAfterScriptPath(comp.path, env);
    if (scriptPath) {
      units.push({
        path: comp.path,
        scriptPath,
        componentKey,
        componentType,
      });
    }

    const modules = await discoverModules(comp);
    for (const mod of modules) {
      const modScriptPath = await getConfigSetupAfterScriptPath(mod.path, env);
      if (modScriptPath) {
        units.push({
          path: mod.path,
          scriptPath: modScriptPath,
          componentKey,
          moduleAlias: path.basename(mod.path),
          componentType,
        });
      }
    }
  }

  return units;
}

/**
 * Run after-scripts for one env; throw if any script exits non-zero
 * @intent Invoke config.setup.after hooks after config setup prompts and resolve
 */
export async function runConfigSetupAfterScripts(
  projectRoot: string,
  env: string,
  options?: RunSetupScriptOptions,
): Promise<void> {
  const units = computeBuildOrderForUnits(await discoverConfigSetupAfterUnits(projectRoot, env));
  for (const unit of units) {
    const label = formatLifecycleUnitLabel(unit);
    Logger.info(`Running config.setup.after for ${label} (env=${env})`);
    const out = await runSetupScript(unit, projectRoot, env, {
      ni: Boolean(options?.ni),
      verbose: options?.verbose,
      inheritStdio: !options?.ni,
    });
    if (out.status === 'failed') {
      throw new Error(`config.setup.after failed for ${label}: ${out.error ?? 'non-zero exit'}`);
    }
  }
}

/**
 * Discover all setup units (libs, components, and modules) that have setup scripts
 * @intent Discover setup units by presence of setup scripts; when env provided prefer setup.<env>.sh
 */
export async function discoverSetupUnits(projectRoot: string, env?: string): Promise<SetupUnit[]> {
  const units: SetupUnit[] = await collectLibScriptUnits(projectRoot, (unitPath) =>
    getSetupScriptPath(unitPath, env),
  );
  const components = await discoverComponents(projectRoot);

  for (const comp of components) {
    const componentKey = path.basename(comp.path);
    const componentType = (comp.package as { thonnas?: { component_type?: string } })?.thonnas?.component_type ?? '';
    const scriptPath = await getSetupScriptPath(comp.path, env);
    if (scriptPath) {
      units.push({
        path: comp.path,
        scriptPath,
        componentKey,
        componentType,
      });
    }

    const modules = await discoverModules(comp);
    for (const mod of modules) {
      const modScriptPath = await getSetupScriptPath(mod.path, env);
      if (modScriptPath) {
        units.push({
          path: mod.path,
          scriptPath: modScriptPath,
          componentKey,
          moduleAlias: path.basename(mod.path),
          componentType,
        });
      }
    }
  }

  return units;
}

export interface DiscoverSetupOptions {
  env?: string;
  componentKey?: string;
  moduleKey?: string;
  /** Filter to a single installed lib key under .thonnas/libs */
  libKey?: string;
  skipIfMissing?: boolean;
  /** Glob patterns for component, module, or lib names to skip (e.g. "mobile*", "tm-health-check") */
  skip?: string[];
}

/**
 * Discover setup units with --env, --component, --module, skip-if-missing options
 * @intent Support same filter options as build for setup
 */
export async function discoverSetupWithOptions(
  projectRoot: string,
  opts: DiscoverSetupOptions = {},
): Promise<SetupUnit[]> {
  const { env, skipIfMissing = true } = opts;
  const units = applyLifecycleFilters(await discoverSetupUnits(projectRoot, env), opts);

  if (opts.libKey && skipIfMissing && units.length === 0) {
    const anyWithKey = (await discoverSetupUnits(projectRoot, env)).some(
      (u) => u.isLib && u.componentKey === opts.libKey,
    );
    if (!anyWithKey) return [];
  }

  if (opts.componentKey && skipIfMissing && units.length === 0) {
    const anyWithKey = (await discoverSetupUnits(projectRoot, env)).some(
      (u) => !u.isLib && u.componentKey === opts.componentKey,
    );
    if (!anyWithKey) return [];
  }

  return units;
}

/** Options for runSetupScript (e.g. non-interactive pass-through) */
export interface RunSetupScriptOptions {
  /** When true, pass --ni to script and set THONNAS_NI=1 so component/module setup scripts can run non-interactively */
  ni?: boolean;
  /** When true, stream script stdout/stderr to process.stdout/stderr so component output is visible */
  verbose?: boolean;
  /** When true, attach stdin/stdout/stderr so interactive after-hooks (e.g. thonnas login) can prompt */
  inheritStdio?: boolean;
}

type BashScriptResult = { stdout: string; stderr: string };

// @intent Run a bash lifecycle script; inherit stdio when the hook must prompt
function runBashScript(
  scriptPath: string,
  extraArgs: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; inheritStdio?: boolean },
): Promise<BashScriptResult> {
  return new Promise((resolve, reject) => {
    const child = spawn('bash', [scriptPath, ...extraArgs], {
      cwd: opts.cwd,
      env: opts.env,
      stdio: opts.inheritStdio ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    if (!opts.inheritStdio) {
      child.stdout?.on('data', (chunk: Buffer | string) => {
        stdout += String(chunk);
      });
      child.stderr?.on('data', (chunk: Buffer | string) => {
        stderr += String(chunk);
      });
    }
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      const err = new Error(`Command failed: bash ${scriptPath} (exit ${code ?? 1})`) as Error & {
        stdout?: string;
        stderr?: string;
      };
      err.stdout = stdout;
      err.stderr = stderr;
      reject(err);
    });
  });
}

/**
 * Run scripts/setup.sh or scripts/setup.<env>.sh for a single unit with THONNAS_ENV, THONNAS_PROJECT_ROOT, THONNAS_CLI_VERSION, and optional THONNAS_PROJECT_NAME
 * @intent Execute setup script in unit directory; pass env so scripts see same project root as build
 */
export async function runSetupScript(
  unit: SetupUnit,
  projectRoot: string,
  env?: string,
  options?: RunSetupScriptOptions,
): Promise<RunBuildScriptResult> {
  const start = Date.now();
  const effectiveEnv = env ?? process.env.THONNAS_ENV ?? 'development';
  const execEnv = await mergeThonnasScriptChildEnv(projectRoot, { configEnv: effectiveEnv, instance: 'allocate' });
  execEnv.THONNAS_ENV = effectiveEnv;
  if (options?.ni) {
    execEnv.THONNAS_NI = '1';
  }
  const extraArgs = options?.ni ? ['--ni'] : [];
  try {
    const { stdout, stderr } = await runBashScript(unit.scriptPath, extraArgs, {
      cwd: unit.path,
      env: execEnv,
      inheritStdio: Boolean(options?.inheritStdio),
    });
    const durationMs = Date.now() - start;
    if (options?.verbose) {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
    } else {
      if (stderr && stderr.trim()) Logger.verbose(`stderr from ${unit.componentKey}: ${stderr.trim()}`);
      if (stdout && stdout.trim()) Logger.verbose(`stdout: ${stdout.trim()}`);
    }
    return { status: 'success', durationMs, stdout, stderr };
  } catch (err: unknown) {
    const durationMs = Date.now() - start;
    const message = err instanceof Error ? err.message : String(err);
    const stdout = (err as { stdout?: string })?.stdout;
    const stderr = (err as { stderr?: string })?.stderr;
    if (options?.verbose) {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
    }
    return { status: 'failed', durationMs, error: message, stdout, stderr };
  }
}

/**
 * Discover all build units (libs, components, and modules) that have build scripts
 * @intent Discover buildable units by presence of build scripts; prefer build.<env>.sh when env provided
 */
export async function discoverBuildableUnits(projectRoot: string, env?: string): Promise<BuildUnit[]> {
  const units: BuildUnit[] = await collectLibScriptUnits(projectRoot, (unitPath) =>
    getBuildScriptPath(unitPath, env),
  );
  const components = await discoverComponents(projectRoot);

  for (const comp of components) {
    const componentKey = path.basename(comp.path);
    const componentType = (comp.package as { thonnas?: { component_type?: string } })?.thonnas?.component_type ?? '';
    const componentScriptPath = await getBuildScriptPath(comp.path, env);
    if (componentScriptPath) {
      units.push({
        path: comp.path,
        scriptPath: componentScriptPath,
        componentKey,
        componentType,
      });
    }

    const modules = await discoverModules(comp);
    for (const mod of modules) {
      const moduleScriptPath = await getBuildScriptPath(mod.path, env);
      if (moduleScriptPath) {
        units.push({
          path: mod.path,
          scriptPath: moduleScriptPath,
          componentKey,
          moduleAlias: path.basename(mod.path),
          componentType,
        });
      }
    }
  }

  return units;
}

/**
 * Discover all test units (libs, components, and modules) that have test scripts
 * @intent Discover testable units by presence of test scripts; prefer test.<suite>.sh when suite provided — sibling to discoverBuildableUnits, not a parameterization of it
 */
export async function discoverTestableUnits(projectRoot: string, suite?: string): Promise<BuildUnit[]> {
  const units: BuildUnit[] = await collectLibScriptUnits(projectRoot, (unitPath) =>
    getTestScriptPath(unitPath, suite),
  );
  const components = await discoverComponents(projectRoot);

  for (const comp of components) {
    const componentKey = path.basename(comp.path);
    const componentType = (comp.package as { thonnas?: { component_type?: string } })?.thonnas?.component_type ?? '';
    const componentScriptPath = await getTestScriptPath(comp.path, suite);
    if (componentScriptPath) {
      units.push({
        path: comp.path,
        scriptPath: componentScriptPath,
        componentKey,
        componentType,
      });
    }

    const modules = await discoverModules(comp);
    for (const mod of modules) {
      const moduleScriptPath = await getTestScriptPath(mod.path, suite);
      if (moduleScriptPath) {
        units.push({
          path: mod.path,
          scriptPath: moduleScriptPath,
          componentKey,
          moduleAlias: path.basename(mod.path),
          componentType,
        });
      }
    }
  }

  return units;
}

/**
 * Filter units by --component key; returns subset or all if no key
 * @intent Apply --component filter without selecting installed libs
 */
export function applyComponentFilter<T extends { componentKey: string; isLib?: boolean }>(
  units: T[],
  componentKey?: string,
): T[] {
  if (!componentKey) return units;
  return units.filter((u) => !u.isLib && u.componentKey === componentKey);
}

/**
 * Filter units by --lib key; returns subset or all if no key
 * @intent Apply --lib filter to installed libs only
 */
export function applyLibFilter<T extends { componentKey: string; isLib?: boolean }>(
  units: T[],
  libKey?: string,
): T[] {
  if (!libKey) return units;
  return units.filter((u) => Boolean(u.isLib) && u.componentKey === libKey);
}

/**
 * Label a setup/build/after-script unit for logs
 * @intent Distinguish libs from components and modules in CLI output
 */
export function formatLifecycleUnitLabel(unit: {
  componentKey: string;
  moduleAlias?: string;
  isLib?: boolean;
}): string {
  if (unit.isLib) return `lib:${unit.componentKey}`;
  return unit.moduleAlias ? `${unit.componentKey}/${unit.moduleAlias}` : unit.componentKey;
}

/**
 * Filter units by --module key when provided
 * @intent Apply --module targeting (build and setup units)
 */
export function filterByModule<T extends { moduleAlias?: string }>(units: T[], moduleKey?: string): T[] {
  if (!moduleKey) return units;
  const modKey = moduleKey.startsWith('tm-') ? moduleKey : `tm-${moduleKey}`;
  return units.filter(
    (u) => u.moduleAlias === modKey || u.moduleAlias === moduleKey,
  );
}

export interface DiscoverBuildableOptions {
  env?: string;
  componentKey?: string;
  moduleKey?: string;
  /** Filter to a single installed lib key under .thonnas/libs */
  libKey?: string;
  skipIfMissing?: boolean;
  /** Glob patterns for component, module, or lib names to skip (e.g. "mobile*", "tm-health-check") */
  skip?: string[];
}

/**
 * Discover buildable units with --env, --component, --module, skip-if-missing options
 * @intent Support --env for build.<env>.sh / build.sh; --component/--module and skip-if-missing
 */
export async function discoverBuildableWithOptions(
  projectRoot: string,
  opts: DiscoverBuildableOptions = {},
): Promise<BuildUnit[]> {
  const { env, skipIfMissing = true } = opts;
  const units = applyLifecycleFilters(await discoverBuildableUnits(projectRoot, env), opts);

  if (opts.libKey && skipIfMissing && units.length === 0) {
    const anyWithKey = (await discoverBuildableUnits(projectRoot, env)).some(
      (u) => u.isLib && u.componentKey === opts.libKey,
    );
    if (!anyWithKey) return [];
  }

  if (opts.componentKey && skipIfMissing && units.length === 0) {
    const anyWithKey = (await discoverBuildableUnits(projectRoot, env)).some(
      (u) => !u.isLib && u.componentKey === opts.componentKey,
    );
    if (!anyWithKey) return [];
  }

  return units;
}

export interface DiscoverTestableOptions {
  suite?: string;
  componentKey?: string;
  moduleKey?: string;
  libKey?: string;
  skipIfMissing?: boolean;
  skip?: string[];
}

/**
 * Discover testable units with --suite, --component, --module, skip-if-missing options
 * @intent Support --suite for test.<suite>.sh / test.sh; --component/--module and skip-if-missing — sibling to discoverBuildableWithOptions
 */
export async function discoverTestableWithOptions(
  projectRoot: string,
  opts: DiscoverTestableOptions = {},
): Promise<BuildUnit[]> {
  const { suite, skipIfMissing = true } = opts;
  const units = applyLifecycleFilters(await discoverTestableUnits(projectRoot, suite), opts);

  if (opts.libKey && skipIfMissing && units.length === 0) {
    const anyWithKey = (await discoverTestableUnits(projectRoot, suite)).some(
      (u) => u.isLib && u.componentKey === opts.libKey,
    );
    if (!anyWithKey) return [];
  }

  if (opts.componentKey && skipIfMissing && units.length === 0) {
    const anyWithKey = (await discoverTestableUnits(projectRoot, suite)).some(
      (u) => !u.isLib && u.componentKey === opts.componentKey,
    );
    if (!anyWithKey) return [];
  }

  return units;
}

type LifecycleFilterable = {
  componentKey: string;
  moduleAlias?: string;
  isLib?: boolean;
};

/**
 * Apply --lib, --component, --module, and --skip to discovered lifecycle units
 * @intent Keep setup and build targeting on the same filter rules
 */
function applyLifecycleFilters<T extends LifecycleFilterable>(
  units: T[],
  opts: { componentKey?: string; moduleKey?: string; libKey?: string; skip?: string[] },
): T[] {
  let next = units;
  if (opts.libKey) {
    next = applyLibFilter(next, opts.libKey);
  } else {
    next = applyComponentFilter(next, opts.componentKey);
    if (opts.moduleKey && opts.moduleKey !== '*') {
      next = filterByModule(next, opts.moduleKey);
    }
  }
  if (opts.skip && opts.skip.length > 0) {
    next = next.filter((u) => !shouldSkipByPatterns(u.componentKey, u.moduleAlias, opts.skip as string[]));
  }
  return next;
}

/** Unit shape used for tiered ordering (build and setup) */
type OrderableUnit = Pick<BuildUnit, 'componentKey' | 'moduleAlias' | 'componentType' | 'isLib'>;

/**
 * Tier for build order: tooling (pm, architecture, cli, dbmigrate, config) -> ai-* -> infra -> db* -> rest
 * @intent Classify unit by component type / key for tiered ordering
 */
function getTier(u: OrderableUnit): number {
  const type = (u.componentType ?? '').toLowerCase();
  const key = u.componentKey.toLowerCase();
  if (TOOLING_TYPES.includes(type)) return TIER_TOOLING;
  if (type.startsWith('ai-') || key.startsWith('ai-')) return TIER_AI;
  if (type === 'infra' || key.startsWith('infra-')) return TIER_INFRA;
  if (type === 'dbt' || key.startsWith('dbt-')) return TIER_DB;
  return TIER_REST;
}

/**
 * Compute build/setup order: libs first (by key), then tooling -> ai-* -> infra -> db* -> rest
 * @intent Run installed libs before component/module tiers
 */
export function computeBuildOrderForUnits<T extends OrderableUnit>(
  units: T[],
  dependencyOrder?: string[] | null,
): T[] {
  const libUnits = units.filter((u) => u.isLib);
  const rest = units.filter((u) => !u.isLib);
  const libsSorted = [...libUnits].sort((a, b) => {
    const keyCmp = a.componentKey.localeCompare(b.componentKey);
    if (keyCmp !== 0) return keyCmp;
    return (a.moduleAlias ?? '').localeCompare(b.moduleAlias ?? '');
  });

  const depOrder = dependencyOrder && dependencyOrder.length > 0 ? dependencyOrder : null;
  const depIndex = (key: string): number => {
    if (!depOrder) return 0;
    const i = depOrder.indexOf(key);
    return i >= 0 ? i : depOrder.length;
  };

  const orderOf = (u: OrderableUnit): [number, number, number, string, string] => {
    const tier = getTier(u);
    const toolingSubOrder =
      tier === TIER_TOOLING ? TOOLING_TYPES.indexOf((u.componentType ?? '').toLowerCase()) : 0;
    const toolingOrder =
      tier === TIER_TOOLING && toolingSubOrder >= 0 ? toolingSubOrder : TOOLING_TYPES.length;
    const depOrderPosition = depIndex(u.componentKey);
    return [tier, toolingOrder, depOrderPosition, u.componentKey, u.moduleAlias ?? ''];
  };

  const restSorted = [...rest].sort((a, b) => {
    const [aTier, aTool, aDep, aKey, aMod] = orderOf(a);
    const [bTier, bTool, bDep, bKey, bMod] = orderOf(b);
    if (aTier !== bTier) return aTier - bTier;
    if (aTier === TIER_TOOLING && aTool !== bTool) return aTool - bTool;
    if (depOrder && aDep !== bDep) return aDep - bDep;
    if (aKey !== bKey) return aKey.localeCompare(bKey);
    return aMod.localeCompare(bMod);
  });

  return [...libsSorted, ...restSorted];
}

export interface RunBuildScriptResult {
  status: 'success' | 'failed';
  durationMs: number;
  error?: string;
  stdout?: string;
  stderr?: string;
}

/** Options for runBuildScript */
export interface RunBuildScriptOptions {
  /** When true, stream script stdout/stderr to process.stdout/stderr so component output is visible */
  verbose?: boolean;
}

/**
 * Run scripts/build.sh for a single unit on the host with standard Thonnas script env (incl. THONNAS_PROJECT_NAME when resolvable)
 * @intent Execute build script in unit directory; pass env so scripts see same project root as thonnas run
 */
export async function runBuildScript(
  unit: BuildUnit,
  projectRoot: string,
  env?: string,
  options?: RunBuildScriptOptions,
): Promise<RunBuildScriptResult> {
  const start = Date.now();
  const effectiveEnv = env ?? process.env.THONNAS_ENV ?? 'development';
  const execEnv = await mergeThonnasScriptChildEnv(projectRoot, { configEnv: effectiveEnv, instance: 'allocate' });
  execEnv.THONNAS_ENV = effectiveEnv;
  try {
    const { stdout, stderr } = await execAsync(`bash "${unit.scriptPath}"`, {
      encoding: 'utf8',
      cwd: unit.path,
      env: execEnv,
    });
    const durationMs = Date.now() - start;
    if (options?.verbose) {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
    } else {
      if (stderr && stderr.trim()) Logger.verbose(`stderr from ${unit.componentKey}: ${stderr.trim()}`);
      if (stdout && stdout.trim()) Logger.verbose(`stdout from ${unit.componentKey}: ${stdout.trim()}`);
    }
    return { status: 'success', durationMs, stdout, stderr };
  } catch (err: unknown) {
    const durationMs = Date.now() - start;
    const message = err instanceof Error ? err.message : String(err);
    const stdout = (err as { stdout?: string })?.stdout;
    const stderr = (err as { stderr?: string })?.stderr;
    if (options?.verbose) {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
    }
    return { status: 'failed', durationMs, error: message, stdout, stderr };
  }
}

/** Options for runTestScript */
export interface RunTestScriptOptions {
  /** When true, stream script stdout/stderr to process.stdout/stderr so component output is visible */
  verbose?: boolean;
  /** Extra args (e.g. --journey <id>, --grep <pattern>) passed through to the script unchanged, never interpreted by the CLI (AC-6.3) */
  extraArgs?: string[];
}

/**
 * Run scripts/test.sh (or scripts/test.<suite>.sh) for a single unit, passing extraArgs through
 * literally via execFile (not a shell string) so user-supplied --journey/--grep values can
 * never be interpreted as shell syntax.
 * @intent Execute test script in unit directory with pass-through extra args (AC-6.3) — sibling to runBuildScript, not a parameterization of it
 */
export async function runTestScript(
  unit: BuildUnit,
  projectRoot: string,
  suite?: string,
  options?: RunTestScriptOptions,
): Promise<RunBuildScriptResult> {
  const start = Date.now();
  const effectiveEnv = process.env.THONNAS_ENV ?? 'development';
  const execEnv = await mergeThonnasScriptChildEnv(projectRoot, { configEnv: effectiveEnv, instance: 'allocate' });
  if (suite) execEnv.THONNAS_TEST_SUITE = suite;
  const extraArgs = options?.extraArgs ?? [];
  try {
    const { stdout, stderr } = await execFileAsync('bash', [unit.scriptPath, ...extraArgs], {
      encoding: 'utf8',
      cwd: unit.path,
      env: execEnv,
    });
    const durationMs = Date.now() - start;
    if (options?.verbose) {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
    } else {
      if (stderr && stderr.trim()) Logger.verbose(`stderr from ${unit.componentKey}: ${stderr.trim()}`);
      if (stdout && stdout.trim()) Logger.verbose(`stdout from ${unit.componentKey}: ${stdout.trim()}`);
    }
    return { status: 'success', durationMs, stdout, stderr };
  } catch (err: unknown) {
    const durationMs = Date.now() - start;
    const message = err instanceof Error ? err.message : String(err);
    const stdout = (err as { stdout?: string })?.stdout;
    const stderr = (err as { stderr?: string })?.stderr;
    if (options?.verbose) {
      if (stdout) process.stdout.write(stdout);
      if (stderr) process.stderr.write(stderr);
    }
    return { status: 'failed', durationMs, error: message, stdout, stderr };
  }
}

/**
 * Aggregate build results into a BuildReport
 * @intent Collect status and basic output for reporting
 */
export function collectResults(
  results: BuildResult[],
  totalDurationMs: number,
): BuildReport {
  const success = results.filter((r) => r.status === 'success').length;
  const failed = results.filter((r) => r.status === 'failed').length;
  const skipped = results.filter((r) => r.status === 'skipped').length;
  return {
    total: results.length,
    success,
    failed,
    skipped,
    durationMs: totalDurationMs,
    results,
  };
}

/**
 * Read version from CLI component (thonnas-package.json or package.json)
 * @intent Deterministic version for dist artifact naming from thonnas-package or package.json
 */
export async function readCliVersion(cliComponentPath: string): Promise<string> {
  const thonnasPath = path.join(cliComponentPath, 'thonnas-package.json');
  const packagePath = path.join(cliComponentPath, 'package.json');
  if (await fs.pathExists(thonnasPath)) {
    const pkg = PackageParser.parseThonnasPackageSync(thonnasPath);
    if (pkg.version) return pkg.version;
  }
  if (await fs.pathExists(packagePath)) {
    const raw = await fs.readJson(packagePath, { throws: false });
    if (raw?.version) return raw.version;
  }
  throw new Error(
    `Cannot read version from ${cliComponentPath}: missing or invalid thonnas-package.json and package.json`,
  );
}

export interface ProduceCliDistOptions {
  /** If true, skip running npm run build (assume dist/ already exists) */
  skipBuild?: boolean;
  /** If true, do not log "Created ..." (caller will log once) */
  quiet?: boolean;
}

/**
 * Produce distributable tarball thonnas-cli-{version}.tar.gz for the CLI component.
 * Stages dist/ and bin/ into a directory and creates a content-agnostic tarball
 * (reuses tar package; does not overload PackageGenerator marketplace packaging).
 * @intent Dedicated CLI-dist path extending build-orchestrator without parallel tarball pipeline
 */
export async function produceCliDistTarball(
  projectRoot: string,
  outputDir: string,
  options: ProduceCliDistOptions = {},
): Promise<string> {
  const componentsDir = path.join(projectRoot, 'components');
  const cliPath = path.join(componentsDir, CLI_COMPONENT_KEY);
  if (!(await fs.pathExists(cliPath))) {
    throw new Error(`CLI component not found at ${cliPath}`);
  }

  const version = await readCliVersion(cliPath);
  const stageName = `thonnas-cli-${version}`;
  const stageDir = path.join(outputDir, stageName);

  if (!options.skipBuild) {
    Logger.info(`Building CLI component before packaging...`);
    execSync('npm run build', { cwd: cliPath, stdio: 'inherit' });
  }

  const distDir = path.join(cliPath, 'dist');
  const binDir = path.join(cliPath, 'bin');
  if (!(await fs.pathExists(distDir))) {
    throw new Error(`CLI dist/ not found at ${distDir}. Run build first.`);
  }

  await fs.ensureDir(stageDir);
  await fs.copy(path.join(cliPath, 'dist'), path.join(stageDir, 'dist'));
  if (await fs.pathExists(binDir)) {
    await fs.copy(binDir, path.join(stageDir, 'bin'));
  }

  const tarballName = `${stageName}.tar.gz`;
  const tarballPath = path.join(outputDir, tarballName);
  await fs.ensureDir(outputDir);
  await tar.create(
    { gzip: true, file: tarballPath, cwd: outputDir },
    [stageName],
  );
  await fs.remove(stageDir);

  if (!options.quiet) {
    Logger.info(`Created ${tarballName} at ${tarballPath}`);
  }
  return tarballPath;
}

