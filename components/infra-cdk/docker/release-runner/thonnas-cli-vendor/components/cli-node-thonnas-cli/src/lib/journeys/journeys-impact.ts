/**
 * Journeys Impact — baseline diff-to-journey mapping (US-8)
 *
 * Composes git-diff-ranges (changed lines), ast-impact-index (declaration ranges + annotations)
 * and owned_paths glob matching (zero-dependency fallback, AC-8.3) into the
 * {directly_touched, indirectly_touched, undeclared} report (AC-8.4).
 */

import { nameMatchesGlob } from '../discovery';
import * as path from 'path';
import { AstImpactIndex } from './ast-impact-index';
import { getChangedLineRanges } from './git-diff-ranges';
import { JourneyValidator, JourneyRecord, JourneyValidateOptions } from './journey-validator';
import { JourneysImpactHandlerRegistry, IncludeHooksMode } from './journeys-impact-handler-registry';
import { UseCaseLinkIndex } from './use-case-link-index';

export interface JourneysImpactReport {
  directly_touched: string[];
  indirectly_touched: string[];
  undeclared: string[];
  detected_by: Record<string, string[]>;
  /** FEAT-015: journeyId -> sorted step ids whose `use_case_ids` match a touched `@usecase` tag. Present only when at
   * least one step was touched; journeys detected via owned_paths/hooks/indirectly (or without step ids) are absent. */
  touched_steps?: Record<string, string[]>;
  /** FEAT-015: sorted domains of every `@usecase` Name on touched declarations that has a declared domain. Present only when non-empty. */
  touched_domains?: string[];
}

export interface JourneysImpactOptions extends JourneyValidateOptions {
  base?: string;
  /** --include-hooks mode (US-9); defaults to 'all' when omitted (AC-9.5) */
  includeHooks?: IncludeHooksMode;
  /** --strict (US-9 AC-9.4): a failed/timed-out hook propagates as a thrown error */
  strict?: boolean;
}

export interface JourneysImpactDetailedResult {
  report: JourneysImpactReport;
  /** The journey list already fetched while computing the report — callers that also need
   * owning-unit info (e.g. TestImpactedCommand) should use this instead of calling
   * JourneyValidator.listJourneys() again (confirmed via code review: a naive
   * TestImpactedCommand was calling listJourneys() a second time, duplicating the same
   * discovery work this function already does — the same category of waste as Phase 1's
   * F-014). */
  journeys: JourneyRecord[];
}

// @intent Match a changed file's path against a journey's owned_paths globs, relative to the
// journey's owning unit directory — the zero-dependency fallback that's always available (AC-8.3)
// @intent exported for journeys coverage (FEAT-015) — same glob semantics as the impact baseline
export function matchesOwnedPaths(record: JourneyRecord, filePath: string): boolean {
  const relative = path.relative(record.unit.path, filePath).replace(/\\/g, '/');
  // @intent nameMatchesGlob's `*` -> `.*` substitution already handles `**` correctly (two
  // consecutive `.*` is still "match anything") — no separate segment-aware handling needed
  return record.journey.owned_paths.some((glob) => nameMatchesGlob(relative, glob));
}

// @intent Walk impacts/downstream_of edges from a set of directly-touched journeys (AC-8.4)
function resolveIndirect(directIds: Set<string>, allJourneys: JourneyRecord[]): Set<string> {
  const byId = new Map(allJourneys.map((r) => [r.journey.id, r.journey]));
  const indirect = new Set<string>();
  for (const id of directIds) {
    const journey = byId.get(id);
    if (!journey) continue;
    for (const edgeId of [...(journey.impacts ?? []), ...(journey.downstream_of ?? [])]) {
      if (!directIds.has(edgeId)) indirect.add(edgeId);
    }
  }
  return indirect;
}

// .txt is deliberately absent: requirements.txt and CMakeLists.txt are build inputs, not documentation
const DOCUMENTATION_EXTENSIONS = new Set(['.md', '.mdx', '.rst']);
// SDLC planning and design docs only; project/scripts and project/tests hold real code
const DOCUMENTATION_DIR_PREFIXES = ['project/features/', 'project/docs/'];

// @intent Tell documentation files apart so they never count as undeclared code impact
export function isDocumentationFile(filePath: string, projectRoot: string): boolean {
  const relative = (path.isAbsolute(filePath) ? path.relative(projectRoot, filePath) : filePath)
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
  if (DOCUMENTATION_EXTENSIONS.has(path.extname(relative).toLowerCase())) return true;
  return DOCUMENTATION_DIR_PREFIXES.some((prefix) => relative.startsWith(prefix));
}

// @intent Compose diff ranges, AST declarations, and owned_paths fallback into the impact
// report, also returning the already-fetched journey list for callers that need it (avoids a
// second listJourneys() call — see JourneysImpactDetailedResult)
export async function computeJourneysImpactDetailed(
  projectRoot: string,
  options: JourneysImpactOptions = {},
): Promise<JourneysImpactDetailedResult> {
  const validator = new JourneyValidator(projectRoot);
  // @intent Fetch the full unit list once and reuse it for both the journeys list and the hook
  // registry's discovery — JourneyValidator memoizes discoverUnits() per instance, so this and
  // the listJourneys() call below hit the filesystem only once between them (found during
  // Phase 4's code review: the hook registry's own discoverAll() call was a second, redundant
  // full discovery pass, same category as Phase 1's F-014/Phase 3's F-026)
  const units = await validator.getUnits();
  const allJourneys = await validator.listJourneys(options);
  const changedFiles = await getChangedLineRanges(projectRoot, options.base);

  const astIndex = new AstImpactIndex();
  const directIds = new Set<string>();
  const undeclaredFiles = new Set<string>();
  const detectedBy: Record<string, Set<string>> = {};

  const addDetection = (journeyId: string, source: string) => {
    directIds.add(journeyId);
    if (!detectedBy[journeyId]) detectedBy[journeyId] = new Set();
    detectedBy[journeyId].add(source);
  };

  // @intent Reverse index from @usecase Name -> every journey that declares it in use_case_ids.
  // Fan-out, not 1:1: the same UseCase name can appear in more than one journey's use_case_ids,
  // and a journey typically declares several (one per step), each annotated in a different file.
  const recordsByUseCaseName = new Map<string, JourneyRecord[]>();
  for (const record of allJourneys) {
    for (const useCaseId of record.journey.use_case_ids) {
      const existing = recordsByUseCaseName.get(useCaseId) ?? [];
      existing.push(record);
      recordsByUseCaseName.set(useCaseId, existing);
    }
  }

  // @intent FEAT-015 — step and domain lookups share the validator's link index (design A7); built once per run
  // (cheap: reuses the already-fetched journeys plus one file-level metadata read per unit)
  const linkIndex = new UseCaseLinkIndex(allJourneys, await validator.listUnitMeta(options));
  const touchedSteps: Record<string, Set<string>> = {};
  const touchedDomains = new Set<string>();

  for (const changedFile of changedFiles) {
    const isDocumentation = isDocumentationFile(changedFile.filePath, projectRoot);
    const touchedDeclarations = await astIndex.touchedDeclarations(
      changedFile.filePath,
      changedFile.ranges,
    );

    // @intent owned_paths fallback — always checked, independent of whether annotations exist;
    // a file-level match covers every declaration in the file, annotated or not (AC-8.3)
    const owningRecords = allJourneys.filter((record) =>
      matchesOwnedPaths(record, changedFile.filePath),
    );
    for (const record of owningRecords) {
      addDetection(record.journey.id, 'owned_paths');
    }

    let anyDeclarationCovered = owningRecords.length > 0;
    for (const decl of touchedDeclarations) {
      let covered = owningRecords.length > 0;
      // @intent A declaration can carry more than one @usecase name (Phase 7, AC-17.2) — fan
      // out across every name, not just the first, same reverse-index lookup per name
      for (const useCaseName of decl.useCaseNames ?? []) {
        const records = recordsByUseCaseName.get(useCaseName) ?? [];
        for (const record of records) {
          addDetection(record.journey.id, 'ast-annotation');
          covered = true;
        }
        // @intent FEAT-015 AC-2.2 — which steps carry this name (ast-annotation detection only), and its domain.
        // Steps are taken from the journeys that DIRECTLY declare the name (the loop above), never from a
        // journey that only lists it on a step, so every journey with touched steps is also directly_touched and
        // same-id journeys in other units are not merged in (code review 1)
        for (const record of records) {
          for (const step of record.journey.steps ?? []) {
            if (step.use_case_ids?.includes(useCaseName)) (touchedSteps[record.journey.id] ??= new Set()).add(step.id);
          }
        }
        const domain = linkIndex.domainOf(useCaseName);
        if (domain !== undefined) touchedDomains.add(domain);
      }
      if (covered || isDocumentation) {
        anyDeclarationCovered = true;
      } else {
        // @intent A touched declaration with no matching annotation and no owned_paths
        // coverage is undeclared impact — the diff touched code no journey claims (AC-8.4)
        undeclaredFiles.add(`${changedFile.filePath}:${decl.startLine}`);
      }
    }

    // @intent Changed lines outside any declaration (e.g. module-level code) with no
    // owned_paths coverage are also undeclared, at the file level
    // Documentation files are never undeclared code impact (they can still match owned_paths above)
    if (!isDocumentation && !anyDeclarationCovered && touchedDeclarations.length === 0 && changedFile.ranges.length > 0) {
      undeclaredFiles.add(changedFile.filePath);
    }
  }

  // @intent Fan-out hook contributions (US-9) — merge into the SAME detection map used for
  // 'owned_paths'/'ast-annotation', passing the already-fetched allJourneys/changedFiles down
  // so no hook (or this function) re-derives either (avoids Phase 3's F-026/L-9 category of bug)
  if (options.includeHooks !== 'none') {
    const registry = new JourneysImpactHandlerRegistry(projectRoot);
    const { touchedByHook, coveredByHook } = await registry.runHooks({
      includeHooks: options.includeHooks,
      changedFiles: changedFiles.map((c) => c.filePath),
      allJourneys,
      strict: options.strict,
      units,
    });
    for (const [hookKey, journeyIds] of Object.entries(touchedByHook)) {
      for (const journeyId of journeyIds) {
        addDetection(journeyId, hookKey);
      }
    }
    // @intent Drop undeclared entries a hook claimed coverage of (baseline undeclared tracking
    // runs before hooks, so it cannot know) — entries are "file" or "file:line"
    const hookCovered = new Set(Object.values(coveredByHook).flat());
    if (hookCovered.size > 0) {
      for (const entry of [...undeclaredFiles]) {
        const file = entry.replace(/:\d+$/, '');
        if (hookCovered.has(entry) || hookCovered.has(file)) undeclaredFiles.delete(entry);
      }
    }
  }

  const indirectIds = resolveIndirect(directIds, allJourneys);

  return {
    report: {
      directly_touched: [...directIds],
      indirectly_touched: [...indirectIds],
      undeclared: [...undeclaredFiles],
      detected_by: Object.fromEntries(
        Object.entries(detectedBy).map(([id, sources]) => [id, [...sources]]),
      ),
      // @intent FEAT-015 — additive, omit-when-empty so output without step ids/domains is byte-identical (design A2)
      ...(Object.keys(touchedSteps).length > 0 && {
        touched_steps: Object.fromEntries(
          Object.keys(touchedSteps)
            .sort()
            .map((id) => [id, [...touchedSteps[id]].sort()]),
        ),
      }),
      ...(touchedDomains.size > 0 && { touched_domains: [...touchedDomains].sort() }),
    },
    journeys: allJourneys,
  };
}

// @intent Thin wrapper preserving the original computeJourneysImpact contract (report only) —
// the `thonnas journeys impact` command (Phase 2) keeps this exact call site and JSON shape
export async function computeJourneysImpact(
  projectRoot: string,
  options: JourneysImpactOptions = {},
): Promise<JourneysImpactReport> {
  return (await computeJourneysImpactDetailed(projectRoot, options)).report;
}

