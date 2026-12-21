/**
 * Journeys Impact Handler Registry — fan-out hook discovery/execution (US-9).
 *
 * Unlike `DbMigrateHandlerRegistry` (resolve-to-one), every component/module/lib that declares
 * a `journeys-impact` handler under `thonnas["config.thonnas.handlers"]["journeys-impact"]` is
 * discovered and may contribute to the merged report (AC-9.1).
 */

import * as path from 'path';
import { discoverAll } from '../discovery';
import { PackageParser } from '../package-parser';
import { Logger } from '../logger';
import { loadHandlerModule, pickExport } from '../handler-spec-loader';
import type { JourneyRecord } from './journey-validator';

/** @intent Declaration schema for a journeys-impact hook (AC-9.2) */
export interface JourneysImpactHookDeclaration {
  scope: 'component-local' | 'project-wide';
  technique: 'lexical' | 'syntactic' | 'semantic';
  speed_hint: 'fast' | 'moderate' | 'slow';
  /** "path/to/file#exportName", same spec format dbmigrate-handler-registry.ts uses */
  handler: string;
}

/** @intent Runtime payload passed to a journeys-impact hook handler */
export interface JourneysImpactHookPayload {
  projectRoot: string;
  /** The declaring unit's own directory */
  unitPath: string;
  /** Files touched by the diff (git-diff-ranges.ts output, file paths only) */
  changedFiles: string[];
  /** The already-fetched journey list — avoids a second discovery pass (Phase 3 L-9) */
  allJourneys: JourneyRecord[];
}

export interface JourneysImpactHookResult {
  touchedJourneyIds: string[];
  /** Optional: changed files (as passed in payload.changedFiles) this hook accounts for. Files
   * listed here are removed from the report's `undeclared` list — a hook that claims coverage of
   * a file the baseline scan found no journey for should say so here. Omit to leave `undeclared`
   * untouched (original behaviour). */
  coveredFiles?: string[];
}

export type JourneysImpactHookHandler = (
  payload: JourneysImpactHookPayload,
) => Promise<JourneysImpactHookResult> | JourneysImpactHookResult;

export interface DiscoveredHook {
  unitKey: string;
  unitPath: string;
  declaration: JourneysImpactHookDeclaration;
}

export type IncludeHooksMode = 'all' | 'component-scoped' | 'none';

/** Minimal shape discoverHooks()/runHooks() need per unit — satisfied by both
 * discovery.ts's Discovered{Component,Module,Lib} and journey-validator.ts's JourneyUnit. */
export interface MinimalUnit {
  key: string;
  path: string;
}

export interface RunHooksOptions {
  includeHooks?: IncludeHooksMode;
  changedFiles: string[];
  allJourneys: JourneyRecord[];
  strict?: boolean;
  /** Pre-discovered units, if the caller already ran discovery (e.g. via JourneyValidator) —
   * avoids a second full discoverComponents/discoverModules/discoverLibs pass (same category
   * of bug as Phase 1's F-014/Phase 3's F-026, found during Phase 4's own code review). */
  units?: MinimalUnit[];
}

export interface RunHooksResult {
  /** hook unit key -> journey ids it flagged */
  touchedByHook: Record<string, string[]>;
  /** hook unit key -> changed files that hook declared as covered (optional contract field) */
  coveredByHook: Record<string, string[]>;
  failed: Array<{ hookKey: string; reason: string }>;
}

const HOOK_TIMEOUT_MS = 10_000;

// @intent Dynamically import a declared handler module, via the shared loader this registry
// extracted from dbmigrate-handler-registry.ts's convention — not a second copy of it
function loadHandler(unitPath: string, spec: string): JourneysImpactHookHandler {
  const { exportName, imported } = loadHandlerModule(unitPath, spec);
  const candidate = pickExport(imported, exportName);
  if (typeof candidate !== 'function') {
    throw new Error(`Handler export is not a function (spec: "${spec}")`);
  }
  return candidate as JourneysImpactHookHandler;
}

// @intent Fan-out discovery (not resolve-to-one) of journeys-impact hook declarations (AC-9.1)
export class JourneysImpactHandlerRegistry {
  constructor(private readonly projectRoot: string = process.cwd()) {}

  // @intent Accept a pre-discovered unit list when the caller already ran discovery (see
  // RunHooksOptions.units) — only fall back to a fresh discoverAll() pass when none is given
  async discoverHooks(preDiscovered?: MinimalUnit[]): Promise<DiscoveredHook[]> {
    let units: MinimalUnit[];
    if (preDiscovered) {
      units = preDiscovered;
    } else {
      const { components, modules, libs } = await discoverAll(this.projectRoot);
      units = [...components, ...modules, ...libs].map((u) => ({ key: u.name, path: u.path }));
    }

    const hooks: DiscoveredHook[] = [];
    for (const unit of units) {
      const packagePath = path.join(unit.path, 'thonnas-package.json');
      const pkg = await PackageParser.parseThonnasPackage(packagePath).catch(() => undefined);
      const handlers = pkg?.thonnas?.['config.thonnas.handlers'] as
        | Record<string, unknown>
        | undefined;
      const declaration = handlers?.['journeys-impact'] as JourneysImpactHookDeclaration | undefined;
      if (declaration) {
        hooks.push({ unitKey: unit.key, unitPath: unit.path, declaration });
      }
    }
    return hooks;
  }

  // @intent Filter hooks eligible for this invocation: --include-hooks layered on top of
  // AC-9.3's per-hook footprint gate for component-local hooks
  private isEligible(hook: DiscoveredHook, mode: IncludeHooksMode, changedFiles: string[]): boolean {
    if (mode === 'none') return false;
    if (hook.declaration.scope === 'project-wide') {
      // @intent 'all' makes project-wide hooks eligible; 'component-scoped' excludes them entirely
      return mode === 'all';
    }
    // component-local: eligible under both 'all' and 'component-scoped' (AC-9.5), but only if
    // the diff actually touches a file inside this hook's own unit directory (AC-9.3)
    return changedFiles.some((file) => {
      const relative = path.relative(hook.unitPath, file);
      return !relative.startsWith('..') && !path.isAbsolute(relative);
    });
  }

  // @intent Run one hook with a timeout and independent try/catch (AC-9.4) — never throws
  // unless strict is set by the caller. Clears the timeout timer on the fast path too — an
  // uncleared timer firing after the race already resolved becomes a truly unhandled rejection
  // (no one is awaiting it any more) and crashes the process under Node's default
  // unhandled-rejection policy; found via a real test with a hook that resolves immediately.
  private async runOne(
    hook: DiscoveredHook,
    payload: JourneysImpactHookPayload,
  ): Promise<{ touchedJourneyIds: string[]; coveredFiles: string[] } | { error: string }> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const handler = loadHandler(hook.unitPath, hook.declaration.handler);
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`hook "${hook.unitKey}" timed out after ${HOOK_TIMEOUT_MS}ms`)),
          HOOK_TIMEOUT_MS,
        );
      });
      const result = await Promise.race([Promise.resolve(handler(payload)), timeout]);
      return {
        touchedJourneyIds: result.touchedJourneyIds,
        coveredFiles: result.coveredFiles ?? [],
      };
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : String(err);
      Logger.debug(`journeys-impact hook "${hook.unitKey}" failed: ${reason}`);
      return { error: reason };
    } finally {
      clearTimeout(timer);
    }
  }

  // @intent Public entrypoint: discover, filter by eligibility, run in parallel, merge results (AC-9.3-9.5)
  async runHooks(options: RunHooksOptions): Promise<RunHooksResult> {
    const mode = options.includeHooks ?? 'all';
    const touchedByHook: Record<string, string[]> = {};
    const coveredByHook: Record<string, string[]> = {};
    const failed: Array<{ hookKey: string; reason: string }> = [];
    if (mode === 'none') {
      return { touchedByHook, coveredByHook, failed };
    }

    const hooks = await this.discoverHooks(options.units);
    const eligible = hooks.filter((h) => this.isEligible(h, mode, options.changedFiles));

    const results = await Promise.all(
      eligible.map((hook) =>
        this.runOne(hook, {
          projectRoot: this.projectRoot,
          unitPath: hook.unitPath,
          changedFiles: options.changedFiles,
          allJourneys: options.allJourneys,
        }).then((result) => ({ hook, result })),
      ),
    );

    for (const { hook, result } of results) {
      if ('error' in result) {
        failed.push({ hookKey: hook.unitKey, reason: result.error });
        if (options.strict) {
          throw new Error(`journeys-impact hook "${hook.unitKey}" failed: ${result.error}`);
        }
      } else {
        touchedByHook[hook.unitKey] = result.touchedJourneyIds;
        coveredByHook[hook.unitKey] = result.coveredFiles;
      }
    }

    return { touchedByHook, coveredByHook, failed };
  }
}

