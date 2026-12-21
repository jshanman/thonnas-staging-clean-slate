/**
 * `ai sync` pass orchestration (FEAT-017 Phase 4): the project pass, then the safe global pass.
 *
 * Rules (each has a test): no global content means the project pass only and nothing is created under the
 * global root; `--no-global` and `--global-only` pick one pass; outside a project only the global pass runs;
 * a lib the project also has is excluded from the global pass (project copy wins); one pass failing never
 * discards the other's result; flags override user-level preferences which override defaults; the global pass
 * calls `runGlobalSync` only (never `runGlobalRulesync`).
 *
 * @usecase GlobalLibSync@1.0.0
 */
import * as path from 'path';
import { discoverLibs } from '../discovery';
import { ThonnasError } from '../errors';
import { getGlobalRoot, GLOBAL_HOME_ENV } from '../thonnas-paths';
import { hasThonnasHomeOverride } from '../local-instances/home';
import { readGlobalSyncManifest, runGlobalSync, type GlobalSyncResult } from './global-sync';
import { readGlobalAiPrefs, type GlobalAiPrefs } from './global-ai-prefs';
import {
  DEFAULT_GLOBAL_TARGETS,
  GLOBAL_VERIFIED_FEATURES,
  runAiRulesync,
  type AiSyncOptions,
  type AiSyncResult,
} from './rulesync-runner';

export type PassStatus = 'ok' | 'failed' | 'skipped';

export interface PassOutcome<T> {
  status: PassStatus;
  /** Why a pass was skipped. */
  reason?: string;
  error?: string;
  /** The original error of a failed pass, so the command can apply its exit code and hints. */
  cause?: unknown;
  result?: T;
}

export interface AiSyncPassesOptions {
  /** The thonnas project, or null when the command runs outside any project. */
  projectRoot: string | null;
  noGlobal?: boolean;
  globalOnly?: boolean;
  /** `--targets`: applies to both passes (the global pass uses the claudecode/cursor overlap). */
  targets?: string[];
  profile?: AiSyncOptions['profile'];
  keepTemp?: boolean;
  dryRun?: boolean;
  check?: boolean;
  quiet?: boolean;
  json?: boolean;
  yes?: boolean;
  /** Test seam: preferences instead of reading the user-level file. */
  prefs?: GlobalAiPrefs;
  /** Test seams. */
  runProject?: (options: AiSyncOptions) => Promise<AiSyncResult>;
  runGlobal?: typeof runGlobalSync;
}

export interface AiSyncPassesResult {
  project: PassOutcome<AiSyncResult>;
  global: PassOutcome<GlobalSyncResult>;
  /** Human notices (skipped libs, ignored targets, home notice, nothing to sync), each once. */
  notices: string[];
  /** Warnings of both passes, each once. */
  warnings: string[];
  nothingToSync: boolean;
  failed: boolean;
  /** `--check` found the global output out of date. */
  checkFailed: boolean;
  projectRoot: string | null;
}

// @intent Global targets: flag, then preference, then default; only claudecode and cursor are verified for the global pass
export function resolveGlobalTargets(
  flagTargets: string[] | undefined,
  prefTargets: string[] | undefined,
): { targets: string[]; ignored: string[] } {
  const requested = flagTargets && flagTargets.length > 0 ? flagTargets : prefTargets && prefTargets.length > 0 ? prefTargets : [...DEFAULT_GLOBAL_TARGETS];
  const supported = Object.keys(GLOBAL_VERIFIED_FEATURES);
  return {
    targets: requested.filter((target) => supported.includes(target)),
    ignored: requested.filter((target) => !supported.includes(target)),
  };
}

const skipped = <T>(reason: string): PassOutcome<T> => ({ status: 'skipped', reason });

// @intent True only under tests that did not redirect the global root: the real home must never be read there
function testEnvWithoutGlobalRoot(): boolean {
  return process.env.NODE_ENV === 'test' && !process.env[GLOBAL_HOME_ENV]?.trim() && !hasThonnasHomeOverride();
}

// @intent Read-only, advisory: are there machine-wide libs, or outputs of an earlier global sync to clean up?
async function hasGlobalContent(globalRoot: string): Promise<boolean> {
  if ((await discoverLibs(globalRoot)).length > 0) return true;
  const { manifest } = await readGlobalSyncManifest(globalRoot);
  return Boolean(manifest && manifest.outputs.length > 0);
}

// @usecase GlobalLibSync@1.0.0
// @intent Run the project pass and the global pass independently and report both (AC-3.1, AC-3.2, AC-3.7, AC-5.1, AC-6.1)
export async function runAiSyncPasses(options: AiSyncPassesOptions): Promise<AiSyncPassesResult> {
  if (options.noGlobal && options.globalOnly) {
    throw new ThonnasError('--no-global and --global-only cannot be combined.', 2);
  }
  const runProject = options.runProject ?? runAiRulesync;
  const runGlobal = options.runGlobal ?? runGlobalSync;
  const notices: string[] = [];
  const warnings: string[] = [];
  const addWarnings = (list: string[] | undefined) => {
    for (const warning of list ?? []) if (!warnings.includes(warning)) warnings.push(warning);
  };

  // ---- project pass
  let project: PassOutcome<AiSyncResult>;
  if (options.globalOnly) {
    project = skipped('--global-only');
  } else if (!options.projectRoot) {
    project = skipped('not inside a thonnas project');
  } else {
    try {
      const result = await runProject({
        projectRoot: options.projectRoot,
        targets: options.targets,
        profile: options.profile,
        keepTemp: options.keepTemp,
        dryRun: options.dryRun,
        check: options.check,
        quiet: options.quiet,
      });
      project = { status: 'ok', result };
      addWarnings(result.aggregation?.warnings);
    } catch (error) {
      project = { status: 'failed', error: (error as Error).message, cause: error };
    }
  }

  // ---- global pass: decide read-only, then call runGlobalSync (which takes its own lock and re-reads everything)
  let global: PassOutcome<GlobalSyncResult>;
  if (options.noGlobal) {
    global = skipped('--no-global');
  } else if (testEnvWithoutGlobalRoot()) {
    global = skipped('test environment without THONNAS_GLOBAL_HOME');
  } else {
    global = await decideAndRunGlobal(options, runGlobal, notices, addWarnings);
  }

  // ---- derived state
  if (global.status === 'ok' && global.result) {
    for (const excluded of global.result.excludedLibs ?? []) {
      notices.push(`Skipped machine-wide lib "${excluded.key}": this project has its own copy (project copy wins).`);
    }
    const changed = (global.result.files ?? []).filter((file) => file.action !== 'unchanged');
    if (project.status === 'ok' && !options.dryRun && !options.check && changed.length > 0) {
      notices.push(
        `Also applied machine-wide libs to your home directory (${changed.length} file(s) for ${(global.result.targets ?? []).join(', ')}); use --no-global to skip.`,
      );
    }
  }

  const nothingToSync = project.status === 'skipped' && global.status === 'skipped';
  if (nothingToSync) {
    const standard =
      project.reason === 'not inside a thonnas project' && (global.reason ?? '').startsWith('no machine-wide libs');
    notices.push(
      standard
        ? 'Nothing to sync: you are not inside a thonnas project and no machine-wide libs are installed. Install one with `thonnas install <lib> -g`.'
        : `Nothing to sync (project pass: ${project.reason}; global pass: ${global.reason}).`,
    );
  }

  return {
    project,
    global,
    notices,
    warnings,
    nothingToSync,
    failed: project.status === 'failed' || global.status === 'failed',
    checkFailed: Boolean(options.check && global.status === 'ok' && global.result?.status === 'checked' && global.result.hasDiff),
    projectRoot: options.projectRoot,
  };
}

async function decideAndRunGlobal(
  options: AiSyncPassesOptions,
  runGlobal: typeof runGlobalSync,
  notices: string[],
  addWarnings: (list: string[] | undefined) => void,
): Promise<PassOutcome<GlobalSyncResult>> {
  let globalRoot: string;
  try {
    globalRoot = path.resolve(getGlobalRoot());
  } catch (error) {
    return { status: 'failed', error: (error as Error).message };
  }

  const prefsResult = options.prefs ? { ...options.prefs, warnings: [] as string[] } : await readGlobalAiPrefs(globalRoot);
  addWarnings(prefsResult.warnings);
  // flags override preferences: --global-only asks for the global pass explicitly
  if (!options.globalOnly && prefsResult.enabled === false) {
    return skipped('disabled by the preference ai.global.enabled');
  }

  const { targets, ignored } = resolveGlobalTargets(options.targets, prefsResult.targets);
  if (ignored.length > 0 && targets.length > 0) {
    notices.push(`Target(s) ${ignored.join(', ')} are not supported by the global pass and were ignored there (supported: ${Object.keys(GLOBAL_VERIFIED_FEATURES).join(', ')}).`);
  }
  if (targets.length === 0) {
    return skipped(`no global-capable target in the requested targets (${ignored.join(', ') || 'none'}); the global pass supports ${Object.keys(GLOBAL_VERIFIED_FEATURES).join(', ')}`);
  }

  try {
    // An unreadable pre-check is not a failure: runGlobalSync decides under its own lock
    const hasContent = await hasGlobalContent(globalRoot).catch(() => true);
    if (!hasContent) {
      return skipped('no machine-wide libs installed and no earlier global sync to clean up');
    }
    // The project's own libs win over machine-wide copies of the same key (AC-5.1)
    const excludeLibKeys = options.projectRoot ? (await discoverLibs(options.projectRoot)).map((lib) => lib.key) : [];
    const result = await runGlobal({
      targets,
      excludeLibKeys,
      dryRun: options.dryRun,
      check: options.check,
      yes: options.yes,
      json: options.json,
      // the command prints the global summary; the sync stays quiet so lines are not doubled
      quiet: true,
    });
    addWarnings(result.warnings);
    return { status: 'ok', result };
  } catch (error) {
    return { status: 'failed', error: (error as Error).message };
  }
}

