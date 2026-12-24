/**
 * Strategy Requirement Resolver — classification engine for FEAT-011.
 *
 * Pure, registry-in/statuses-out: for every installed instance's
 * requires_strategies entry, finds every installed instance implementing
 * that strategy and classifies the result as a gap (zero candidates),
 * unambiguous (one), or ambiguous (more than one). No I/O, no prompting,
 * no AI — those live in strategy-resolution-ai.ts / strategy-resolution-cli.ts.
 *
 * Consumers AND providers are drawn from components (registry.list()), modules
 * (registry.listModuleParticipants()), and libs (registry.listLibParticipants()) -- any of them can
 * independently require a strategy, and independently implement one too.
 */

import { ComponentRegistry } from '../discovery/component-registry';
import { buildComponentInstanceKey } from '../utils/component-instance';
import { StrategyMappingFile } from '../../lib/types';
import type { NormalizedStrategyRequirement } from '../../lib/types';
import { findResolution } from '../../lib/strategy-mapping';

export interface StrategyNeed {
  /** Instance key of the component/module declaring the need. */
  consumer: string;
  strategy: string;
  purpose: string;
}

export type StrategyRequirementStatus =
  | { status: 'gap'; need: StrategyNeed }
  | { status: 'unambiguous'; need: StrategyNeed; resolvedTo: string }
  | { status: 'ambiguous'; need: StrategyNeed; candidates: string[] };

/**
 * Classify every requires_strategies entry across the whole project.
 * Whole-project, not just a newly-installed package: installing one
 * component can change another already-installed component's status too
 * (newly create ambiguity, or newly fill a gap) -- see design §4 step 1.
 */
export function classifyStrategyRequirements(registry: ComponentRegistry): StrategyRequirementStatus[] {
  const entries = registry.list();
  const moduleParticipants = registry.listModuleParticipants();
  const libParticipants = registry.listLibParticipants();
  const results: StrategyRequirementStatus[] = [];

  // @intent Unified provider pool: a strategy can be implemented by a component, one of its own
  // modules, or an installed lib -- candidates for every requires_strategies need are drawn from
  // all three.
  const providers: { instanceKey: string; implementsStrategies: string[] }[] = [
    ...entries.map((entry) => ({
      instanceKey: buildComponentInstanceKey(entry.key, entry.componentAlias),
      implementsStrategies: entry.implementsStrategies ?? [],
    })),
    ...moduleParticipants.map((participant) => ({
      instanceKey: participant.instanceKey,
      implementsStrategies: participant.implementsStrategies,
    })),
    ...libParticipants.map((participant) => ({
      instanceKey: participant.instanceKey,
      implementsStrategies: participant.implementsStrategies,
    })),
  ];

  const classifyNeeds = (consumer: string, requirements: NormalizedStrategyRequirement[]) => {
    for (const req of requirements) {
      const candidates = providers
        .filter((provider) => provider.implementsStrategies.includes(req.strategy))
        .map((provider) => provider.instanceKey);

      const need: StrategyNeed = { consumer, strategy: req.strategy, purpose: req.purpose };

      if (candidates.length === 0) {
        results.push({ status: 'gap', need });
      } else if (candidates.length === 1) {
        results.push({ status: 'unambiguous', need, resolvedTo: candidates[0] });
      } else {
        results.push({ status: 'ambiguous', need, candidates });
      }
    }
  };

  for (const entry of entries) {
    classifyNeeds(buildComponentInstanceKey(entry.key, entry.componentAlias), entry.requiresStrategies ?? []);
  }
  for (const participant of moduleParticipants) {
    classifyNeeds(participant.instanceKey, participant.requiresStrategies);
  }
  for (const participant of libParticipants) {
    classifyNeeds(participant.instanceKey, participant.requiresStrategies);
  }

  return results;
}

export interface PendingAmbiguousResolution {
  need: StrategyNeed;
  candidates: string[];
  /** Why this needs a (re-)decision: never resolved before, or the candidate set drifted since it was. */
  reason: 'not-previously-resolved' | 'candidate-set-changed';
}

/**
 * Of the ambiguous statuses, which ones need a decision made or re-made right now.
 * Already-resolved entries whose candidate set hasn't changed are left alone --
 * never silently re-prompt for a stable decision, and never silently keep a
 * stale one once the candidate set has drifted (design §4 step 5).
 */
export function findPendingResolutions(
  statuses: StrategyRequirementStatus[],
  mapping: StrategyMappingFile,
): PendingAmbiguousResolution[] {
  const pending: PendingAmbiguousResolution[] = [];

  for (const status of statuses) {
    if (status.status !== 'ambiguous') continue;
    const existing = findResolution(mapping, status.need.consumer, status.need.purpose);

    if (!existing) {
      pending.push({ need: status.need, candidates: status.candidates, reason: 'not-previously-resolved' });
      continue;
    }

    const candidateSetChanged =
      existing.candidates.length !== status.candidates.length ||
      !existing.candidates.every((c) => status.candidates.includes(c));

    if (candidateSetChanged) {
      pending.push({ need: status.need, candidates: status.candidates, reason: 'candidate-set-changed' });
    }
  }

  return pending;
}

/** Strategy needs with zero installed implementers -- surfaced immediately, not deferred to deploy time. */
export function findGaps(statuses: StrategyRequirementStatus[]): StrategyNeed[] {
  return statuses
    .filter((s): s is Extract<StrategyRequirementStatus, { status: 'gap' }> => s.status === 'gap')
    .map((s) => s.need);
}

/**
 * Fail-closed check (AC-3.3): every resolvedTo in the committed mapping must still
 * be an installed instance. Shared by install-time sanity checking and by the
 * read-only consumers (config resolve / infra-cdk / infra-docker) in Phase 3.
 */
export function findDanglingResolutions(mapping: StrategyMappingFile, registry: ComponentRegistry): string[] {
  const installedKeys = new Set([
    ...registry.list().map((entry) => buildComponentInstanceKey(entry.key, entry.componentAlias)),
    ...registry.listModuleParticipants().map((participant) => participant.instanceKey),
    ...registry.listLibParticipants().map((participant) => participant.instanceKey),
  ]);

  return mapping.resolutions
    .filter((resolution) => !installedKeys.has(resolution.resolvedTo))
    .map(
      (resolution) =>
        `Strategy mapping for "${resolution.consumer}" (purpose: ${resolution.purpose}) resolved to ` +
        `"${resolution.resolvedTo}", which is no longer installed. Re-run install to re-resolve, or fix ` +
        `.thonnas/strategy-mapping.json directly.`,
    );
}

