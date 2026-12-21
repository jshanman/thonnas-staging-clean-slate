import * as fs from 'fs-extra';
import * as path from 'path';
import { createRequire } from 'module';
import { Logger } from '../logger';
import { aggregateRulesyncSources, ExcludedLib, RulesyncAggregationResult, RulesyncFeature } from './rulesync-aggregator';
import { assertGlobalRootIsolatedInTests, getGlobalRoot } from '../thonnas-paths';
import {
  ensureClaudeCompatibilityReference,
  ensureClaudeMcpServerTypes,
  isClaudeFileManaged,
  postProcessCursorOutput,
} from './rulesync-post-process';

export type RulesyncTarget = string;
export type { RulesyncFeature };

export interface AiSyncOptions {
  projectRoot: string;
  targets?: RulesyncTarget[];
  profile?: 'project' | 'publisher' | 'component' | 'module';
  keepTemp?: boolean;
  dryRun?: boolean;
  check?: boolean;
  quiet?: boolean;
  rulesyncGenerate?: (options: Record<string, unknown>) => Promise<any>;
}

export interface AiSyncResult {
  aggregation: RulesyncAggregationResult;
  rulesync: any;
  targets: RulesyncTarget[];
}

const DEFAULT_FEATURES: RulesyncFeature[] = ['rules', 'ignore', 'mcp', 'commands', 'subagents', 'skills', 'hooks', 'permissions'];

export function parseRulesyncTargets(value?: string | string[]): RulesyncTarget[] | undefined {
  if (!value) return undefined;
  const rawValues = Array.isArray(value) ? value : [value];
  const targets = rawValues
    .flatMap((item) => item.split(','))
    .map((item) => item.trim())
    .filter(Boolean);
  return targets.length > 0 ? [...new Set(targets)] : undefined;
}

// @intent Every host AI the CLI supports gets its commands, rules and skills by default; Claude Code reads .claude/, not .agents/ or .cursor/
export const DEFAULT_AI_SYNC_TARGETS: readonly RulesyncTarget[] = ['agentsmd', 'cursor', 'claudecode'];

function getDefaultTargetsForProfile(profile?: AiSyncOptions['profile']): RulesyncTarget[] {
  switch (profile) {
    case 'publisher':
    case 'component':
    case 'module':
    case 'project':
    default:
      return [...DEFAULT_AI_SYNC_TARGETS];
  }
}

async function loadRulesync(): Promise<any> {
  try {
    // @intent Keep this as a static require so esbuild includes rulesync in the SEA bundle.
    return require('rulesync');
  } catch (error: any) {
    try {
      // @intent Resolve from this package, not cwd, so linked CLI works from any project root
      const diskRequire = createRequire(__filename);
      return diskRequire('rulesync');
    } catch (fallbackError: any) {
      throw new Error(
        `Embedded rulesync dependency could not be loaded: ${error.message}. ` +
          (fallbackError?.message ? `Fallback resolve failed: ${fallbackError.message}. ` : '') +
          'Rebuild or reinstall the Thonnas CLI package (ensure dependencies are installed).',
      );
    }
  }
}

async function stageProjectConfig(projectRoot: string, stagingRoot: string): Promise<string | undefined> {
  const configPath = path.join(projectRoot, 'rulesync.jsonc');
  if (!(await fs.pathExists(configPath))) return undefined;

  const stagedConfigPath = path.join(stagingRoot, 'rulesync.jsonc');
  await fs.copy(configPath, stagedConfigPath, { overwrite: true });

  const localConfigPath = path.join(projectRoot, 'rulesync.local.jsonc');
  if (await fs.pathExists(localConfigPath)) {
    await fs.copy(localConfigPath, path.join(stagingRoot, 'rulesync.local.jsonc'), { overwrite: true });
  }

  return stagedConfigPath;
}

export async function runAiRulesync(options: AiSyncOptions): Promise<AiSyncResult> {
  const projectRoot = path.resolve(options.projectRoot);
  const aggregation = await aggregateRulesyncSources({
    projectRoot,
    quiet: options.quiet,
  });

  try {
    const rulesync = options.rulesyncGenerate ? { generate: options.rulesyncGenerate } : await loadRulesync();
    const targets = options.targets && options.targets.length > 0
      ? options.targets
      : getDefaultTargetsForProfile(options.profile);
    const configPath = await stageProjectConfig(projectRoot, aggregation.tempRoot);
    // The claudecode target writes the root rule (generic guidance) into CLAUDE.md; remember whether the file was ours so the pointer to AGENTS.md can win afterwards
    const claudeFileWasManaged = await isClaudeFileManaged(projectRoot);

    const result = await rulesync.generate({
      targets,
      features: DEFAULT_FEATURES,
      // @intent Pass the .rulesync source dir directly; inputRoots has no implicit join
      inputRoots: [aggregation.rulesyncRoot],
      outputRoots: [projectRoot],
      configPath,
      simulateCommands: true,
      simulateSubagents: true,
      simulateSkills: true,
      dryRun: Boolean(options.dryRun),
      check: Boolean(options.check),
      silent: true,
    });

    if (!options.dryRun && !options.check && targets.includes('cursor')) {
      await postProcessCursorOutput(projectRoot, path.join(aggregation.rulesyncRoot, 'rules'));
    }
    if (!options.dryRun && !options.check && targets.includes('agentsmd')) {
      await ensureClaudeCompatibilityReference(projectRoot, { replaceExisting: claudeFileWasManaged });
    }
    if (!options.dryRun && !options.check && targets.includes('claudecode')) {
      await ensureClaudeMcpServerTypes(projectRoot);
    }

    if (!options.quiet) {
      Logger.info(
        `AI rules synced for ${targets.join(', ')} ` +
        `(${aggregation.sources.length} source root${aggregation.sources.length === 1 ? '' : 's'}).`,
      );
    }

    return { aggregation, rulesync: result, targets };
  } finally {
    if (options.keepTemp) {
      Logger.warn(`Keeping temporary rulesync workspace: ${aggregation.tempRoot}`);
    } else {
      await fs.remove(aggregation.tempRoot);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Global pass (FEAT-017 Phase 2): machine-wide libs -> tool-global locations through rulesync's global mode.
// Internal API: nothing reaches it from the CLI until Phase 4; backup, manifest, consent and the lock arrive in Phase 3.
// ---------------------------------------------------------------------------------------------------------------------

/** Default tools for the global pass (AC-3.5). */
export const DEFAULT_GLOBAL_TARGETS: RulesyncTarget[] = ['claudecode', 'cursor'];

/** Features the global pass generates by default; MCP, hooks and permissions stay off (AC-4.4). Subagents verified for both default targets (phase-2 notes). */
export const GLOBAL_DEFAULT_FEATURES: RulesyncFeature[] = ['rules', 'commands', 'skills', 'subagents'];

/**
 * Features verified safe per tool for the global pass (phase-3 notes): rules, commands, skills and subagents write
 * only files thonnas names, and existing files are replaced only after a backup. MCP, hooks and permissions replace
 * the user's own entries at key level (or wholesale), so no tool lists them: they stay refused until thonnas pre-merges
 * the user's entries.
 */
export const GLOBAL_VERIFIED_FEATURES: Readonly<Record<string, readonly RulesyncFeature[]>> = {
  claudecode: ['rules', 'commands', 'skills', 'subagents'],
  cursor: ['rules', 'commands', 'skills', 'subagents'],
};

/** Rulesync 43 introduced the global mode the pass depends on. */
const MIN_RULESYNC_MAJOR_FOR_GLOBAL = 43;

const FEATURE_PATH_KEYS: Record<RulesyncFeature, string> = {
  rules: 'rulesPaths',
  ignore: 'ignorePaths',
  mcp: 'mcpPaths',
  commands: 'commandsPaths',
  subagents: 'subagentsPaths',
  skills: 'skillsPaths',
  hooks: 'hooksPaths',
  permissions: 'permissionsPaths',
};

export interface GlobalRulesyncOptions {
  /**
   * Directory rulesync writes into (HOME_DIR for the call). Defaults to the global root, which writes the real
   * tool-global files. The safe global sync renders into a scratch directory instead and installs the files itself.
   */
  outputRoot?: string;
  targets?: RulesyncTarget[];
  features?: RulesyncFeature[];
  /** Lib keys the project already has; the global pass skips them (AC-5.1). */
  excludeLibKeys?: string[];
  dryRun?: boolean;
  check?: boolean;
  quiet?: boolean;
  keepTemp?: boolean;
  rulesyncGenerate?: (options: Record<string, unknown>) => Promise<any>;
  /** Test seam for the installed rulesync version. */
  rulesyncVersion?: () => string | undefined | Promise<string | undefined>;
}

export interface GlobalPlanEntry {
  /** Absolute path under the global root that the run writes. */
  path: string;
  feature: RulesyncFeature;
  /** Tool inferred from the output directory, e.g. `claudecode` for `.claude/...`. */
  tool: string;
  /** True when a file already exists there before the run (a write would replace it; Phase 3 backs these up). */
  exists: boolean;
  /** Lib key that provided the staged file; absent for generated files such as the global lib registry rule. */
  sourceLib?: string;
}

export interface GlobalRulesyncResult {
  scope: 'global';
  globalRoot: string;
  /** Where rulesync wrote (or would write); equals globalRoot unless an `outputRoot` was given. */
  outputRoot: string;
  targets: RulesyncTarget[];
  features: RulesyncFeature[];
  plan: GlobalPlanEntry[];
  /** Per requested target with a known output directory (claudecode, cursor), how many files of each feature it received (AC-3.10). */
  perTarget: Record<string, Partial<Record<RulesyncFeature, number>>>;
  excludedLibs: ExcludedLib[];
  /** Lib sources that contributed content. */
  sourceCount: number;
  warnings: string[];
  dryRun: boolean;
  check: boolean;
  /** `check` mode: whether the on-disk output differs from what a run would write. */
  hasDiff?: boolean;
}

let homeDirOverrideActive = false;

// @usecase GlobalLibSync@1.0.0
// @intent Point rulesync at the global root via HOME_DIR for one call and always restore it (sequential use only)
export async function withHomeDir<T>(root: string, fn: () => Promise<T>): Promise<T> {
  if (homeDirOverrideActive) {
    throw new Error('withHomeDir is not re-entrant: HOME_DIR is process-wide state and must be used sequentially.');
  }
  homeDirOverrideActive = true;
  const hadValue = Object.prototype.hasOwnProperty.call(process.env, 'HOME_DIR');
  const previous = process.env.HOME_DIR;
  process.env.HOME_DIR = root;
  try {
    return await fn();
  } finally {
    if (hadValue) process.env.HOME_DIR = previous;
    else delete process.env.HOME_DIR;
    homeDirOverrideActive = false;
  }
}

// @intent Read the installed rulesync version without its blocked package.json export; undefined when bundled (SEA)
export function readInstalledRulesyncVersion(): string | undefined {
  try {
    const diskRequire = createRequire(__filename);
    let dir = path.dirname(diskRequire.resolve('rulesync'));
    for (let i = 0; i < 6; i++) {
      const candidate = path.join(dir, 'package.json');
      if (fs.existsSync(candidate)) {
        const pkg = fs.readJsonSync(candidate);
        if (pkg?.name === 'rulesync') return String(pkg.version);
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // bundled build: rulesync is embedded and always new enough
  }
  return undefined;
}

// @usecase GlobalLibSync@1.0.0
// @intent Refuse to run the global pass on a rulesync that predates global mode (< 43)
export async function assertRulesyncSupportsGlobal(
  versionProvider: () => string | undefined | Promise<string | undefined> = readInstalledRulesyncVersion,
): Promise<void> {
  const version = await versionProvider();
  if (!version) return;
  const major = Number.parseInt(version.split('.')[0], 10);
  if (Number.isFinite(major) && major < MIN_RULESYNC_MAJOR_FOR_GLOBAL) {
    throw new Error(
      `The global AI sync needs rulesync ${MIN_RULESYNC_MAJOR_FOR_GLOBAL} or newer, but ${version} is installed. Update the Thonnas CLI.`,
    );
  }
}

/** Targets whose global output directory is known, so per-target reporting is reliable (`.claude/`, `.cursor/`). */
const REPORTABLE_TARGETS: ReadonlySet<string> = new Set(['claudecode', 'cursor']);

// @intent Tool that owns an output path, from its first directory segment
function toolOfPath(relativePath: string): string {
  const first = relativePath.replace(/\\/g, '/').split('/')[0];
  if (first === '.claude' || first === '.claude.json') return 'claudecode';
  if (first === '.cursor') return 'cursor';
  return first.replace(/^\./, '') || 'unknown';
}

// @intent Map `.claude/commands/x.md` back to the staged key `commands/x.md` (agents live under staged `subagents`)
function stagedKeyOf(relativePath: string): string {
  const [, dir, ...rest] = relativePath.replace(/\\/g, '/').split('/');
  return `${dir === 'agents' ? 'subagents' : dir}/${rest.join('/')}`;
}

// @intent Turn rulesync's per-feature path lists into absolute, tagged plan entries
async function buildGlobalPlan(
  result: Record<string, any>,
  globalRoot: string,
  features: RulesyncFeature[],
  fileSources: Record<string, string> = {},
): Promise<GlobalPlanEntry[]> {
  const entries: GlobalPlanEntry[] = [];
  for (const feature of features) {
    const paths: string[] = Array.isArray(result?.[FEATURE_PATH_KEYS[feature]]) ? result[FEATURE_PATH_KEYS[feature]] : [];
    for (const rulesyncPath of paths) {
      const absolute = path.isAbsolute(rulesyncPath) ? rulesyncPath : path.join(globalRoot, rulesyncPath);
      const relative = path.relative(globalRoot, absolute);
      const sourceLib = fileSources[stagedKeyOf(relative)];
      entries.push({
        path: absolute,
        feature,
        tool: toolOfPath(relative),
        exists: await fs.pathExists(absolute),
        ...(sourceLib ? { sourceLib } : {}),
      });
    }
  }
  return entries.sort((a, b) => a.path.localeCompare(b.path) || a.feature.localeCompare(b.feature));
}

// @intent Count files per requested target and feature; warn when a target gets none of a feature others got (AC-3.10)
function summarizeTargets(
  plan: GlobalPlanEntry[],
  targets: RulesyncTarget[],
  features: RulesyncFeature[],
): { perTarget: GlobalRulesyncResult['perTarget']; warnings: string[] } {
  // Other targets write to directories this reporting does not know; counting them as zero would warn falsely
  const reportable = targets.filter((target) => REPORTABLE_TARGETS.has(target));
  const perTarget: GlobalRulesyncResult['perTarget'] = {};
  for (const target of reportable) perTarget[target] = {};
  for (const entry of plan) {
    const bucket = perTarget[entry.tool];
    if (!bucket) continue;
    bucket[entry.feature] = (bucket[entry.feature] ?? 0) + 1;
  }
  const warnings: string[] = [];
  for (const feature of features) {
    const producedBySome = reportable.some((target) => (perTarget[target][feature] ?? 0) > 0);
    if (!producedBySome) continue;
    for (const target of reportable) {
      if ((perTarget[target][feature] ?? 0) === 0) {
        warnings.push(`Target "${target}" received no ${feature} from the global pass (not supported globally for that tool).`);
      }
    }
  }
  return { perTarget, warnings };
}

// @usecase GlobalLibSync@1.0.0
// @intent Generate (or plan, or check) the global AI outputs of machine-wide libs through rulesync's global mode
export async function runGlobalRulesync(options: GlobalRulesyncOptions = {}): Promise<GlobalRulesyncResult> {
  assertGlobalRootIsolatedInTests();
  await assertRulesyncSupportsGlobal(options.rulesyncVersion);

  // @intent The global pass takes its root from getGlobalRoot() only, never from a project root (L-8)
  const globalRoot = path.resolve(getGlobalRoot());
  const outputRoot = path.resolve(options.outputRoot ?? globalRoot);
  const targets = options.targets && options.targets.length > 0 ? options.targets : DEFAULT_GLOBAL_TARGETS;
  const features = options.features && options.features.length > 0 ? options.features : GLOBAL_DEFAULT_FEATURES;
  const dryRun = Boolean(options.dryRun);
  const check = Boolean(options.check);

  const aggregation = await aggregateRulesyncSources({
    projectRoot: globalRoot,
    scope: 'global',
    excludeLibKeys: options.excludeLibKeys,
    features,
    quiet: options.quiet,
  });

  try {
    const base: GlobalRulesyncResult = {
      scope: 'global',
      globalRoot,
      outputRoot,
      targets,
      features,
      plan: [],
      perTarget: Object.fromEntries(targets.filter((target) => REPORTABLE_TARGETS.has(target)).map((target) => [target, {}])),
      excludedLibs: aggregation.excludedLibs,
      sourceCount: aggregation.sources.length,
      warnings: [...aggregation.warnings],
      dryRun,
      check,
    };
    if (aggregation.sources.length === 0) {
      return base;
    }

    const rulesync: { generate: (opts: Record<string, unknown>) => Promise<any> } = options.rulesyncGenerate ? { generate: options.rulesyncGenerate } : await loadRulesync();
    const generateOptions = {
      global: true,
      targets,
      features,
      inputRoots: [aggregation.rulesyncRoot],
      // The global pass passes no configPath: rulesync.jsonc is not honored (open question 7)
      simulateCommands: false,
      simulateSubagents: false,
      simulateSkills: false,
      silent: true,
    };

    // Plan first (dry-run) so `exists` reflects the state before any write
    const planned = await withHomeDir(outputRoot, () => rulesync.generate({ ...generateOptions, dryRun: true }));
    const plan = await buildGlobalPlan(planned, outputRoot, features, aggregation.fileSources);
    const { perTarget, warnings } = summarizeTargets(plan, targets, features);

    let hasDiff: boolean | undefined;
    if (check) {
      const checked = await withHomeDir(outputRoot, () => rulesync.generate({ ...generateOptions, check: true }));
      hasDiff = Boolean(checked?.hasDiff);
    } else if (!dryRun) {
      await withHomeDir(outputRoot, () => rulesync.generate({ ...generateOptions, dryRun: false }));
    }

    if (!options.quiet) {
      Logger.info(
        `Global AI ${dryRun ? 'plan' : check ? 'check' : 'sync'} for ${targets.join(', ')}: ` +
          `${plan.length} file${plan.length === 1 ? '' : 's'} from ${aggregation.sources.length} lib${aggregation.sources.length === 1 ? '' : 's'}.`,
      );
    }
    for (const warning of warnings) Logger.warn(warning);

    return { ...base, plan, perTarget, warnings: [...base.warnings, ...warnings], ...(hasDiff === undefined ? {} : { hasDiff }) };
  } finally {
    if (options.keepTemp) {
      Logger.warn(`Keeping temporary rulesync workspace: ${aggregation.tempRoot}`);
    } else {
      await fs.remove(aggregation.tempRoot);
    }
  }
}

// @usecase GlobalLibSync@1.0.0
// @intent Plan the global pass without writing: every path a run would write, tagged with whether it already exists
export async function planGlobalRulesync(options: Omit<GlobalRulesyncOptions, 'dryRun' | 'check'> = {}): Promise<GlobalRulesyncResult> {
  return runGlobalRulesync({ ...options, dryRun: true });
}

