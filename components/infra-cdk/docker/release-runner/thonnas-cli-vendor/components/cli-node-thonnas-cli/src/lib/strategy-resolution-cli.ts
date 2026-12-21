/**
 * Install-time strategy resolution orchestrator (FEAT-011).
 *
 * Called after `thonnas component install` / `thonnas module install`
 * completes. Classifies requires_strategies across the whole project, surfaces
 * gaps immediately, and resolves ambiguous cases per prompter_type -- tech
 * mode prompts with an AI recommendation, vibe mode picks automatically.
 * Writes .thonnas/strategy-mapping.json. Never called from `config resolve`,
 * `infra-cdk`, or `infra-docker` -- those only ever read the committed file
 * (design §4).
 */

import inquirer from 'inquirer';
import { ComponentRegistry } from '../config/discovery/component-registry';
import {
  classifyStrategyRequirements,
  findGaps,
  findPendingResolutions,
  StrategyNeed,
} from '../config/resolution/strategy-requirement-resolver';
import { readStrategyMapping, writeStrategyMapping, upsertResolution } from './strategy-mapping';
import { getAiStrategyRecommendation } from './strategy-resolution-ai';
import { ConfigManager } from './config-manager';
import { StrategyMappingResolution } from './types';
import { Logger } from './logger';

export interface StrategyResolutionSummary {
  gaps: StrategyNeed[];
  resolvedCount: number;
}

/**
 * Run the full install-time resolution pass. Idempotent -- safe to call after
 * every install, even when nothing changed (classify+findPendingResolutions
 * will simply find nothing pending).
 */
export async function resolveStrategyRequirements(
  projectRoot: string,
  opts?: { yes?: boolean },
): Promise<StrategyResolutionSummary> {
  const registry = await ComponentRegistry.load(projectRoot);
  const statuses = classifyStrategyRequirements(registry);
  const gaps = findGaps(statuses);

  if (gaps.length > 0) {
    for (const gap of gaps) {
      Logger.warn(
        `No installed component implements strategy "${gap.strategy}", required by "${gap.consumer}" ` +
          `(purpose: ${gap.purpose}). Search the marketplace for a component/module implementing ` +
          `"${gap.strategy}" and install it, or add a local implementation.`,
      );
    }
  }

  let mapping = await readStrategyMapping(projectRoot);
  const pending = findPendingResolutions(statuses, mapping);
  if (pending.length === 0) {
    return { gaps, resolvedCount: 0 };
  }

  const preferences = await ConfigManager.loadPreferences();
  // @intent --yes means "skip confirmation prompts" project-wide -- it must not leave an
  // unattended install (CI, or this project's own clean-slate staging test) blocked on an
  // interactive inquirer prompt just because prompter_type happens to be "tech" (the default).
  const mode = opts?.yes ? 'vibe' : preferences.prompter_type ?? 'tech';

  for (const item of pending) {
    const resolution =
      mode === 'vibe'
        ? await resolveVibe(projectRoot, item.need, item.candidates)
        : await resolveTech(projectRoot, item.need, item.candidates);
    mapping = upsertResolution(mapping, resolution);
  }

  await writeStrategyMapping(projectRoot, mapping);
  return { gaps, resolvedCount: pending.length };
}

async function resolveTech(
  projectRoot: string,
  need: StrategyNeed,
  candidates: string[],
): Promise<StrategyMappingResolution> {
  const recommendation = await getAiStrategyRecommendation(projectRoot, need, candidates);

  console.log(`\nAmbiguous strategy: ${need.strategy}`);
  console.log(`  Consumer: ${need.consumer} (purpose: ${need.purpose})`);
  if (recommendation) {
    console.log(`\n  AI recommendation: ${recommendation.pick ?? '(no specific pick)'}`);
    console.log(`  ${recommendation.reasoning}\n`);
  }

  const { choice } = await inquirer.prompt<{ choice: string }>([
    {
      type: 'list',
      name: 'choice',
      message: `Choose which component resolves "${need.strategy}" for ${need.consumer}:`,
      choices: candidates,
      default: recommendation?.pick,
    },
  ]);

  return {
    strategy: need.strategy,
    consumer: need.consumer,
    purpose: need.purpose,
    resolvedTo: choice,
    candidates,
    resolvedBy: 'user',
    reasoning: recommendation?.reasoning ?? 'No AI recommendation available; user chose without one.',
    decidedAt: new Date().toISOString(),
  };
}

async function resolveVibe(
  projectRoot: string,
  need: StrategyNeed,
  candidates: string[],
): Promise<StrategyMappingResolution> {
  const recommendation = await getAiStrategyRecommendation(projectRoot, need, candidates);
  const resolvedTo = recommendation?.pick ?? candidates[0];
  const reasoning = recommendation?.pick
    ? recommendation.reasoning
    : `No host AI provider was available; defaulted deterministically to the first candidate (${candidates[0]}). ` +
      'Review this choice manually.';

  Logger.info(`Vibe mode: resolved "${need.strategy}" for ${need.consumer} -> ${resolvedTo}`);

  return {
    strategy: need.strategy,
    consumer: need.consumer,
    purpose: need.purpose,
    resolvedTo,
    candidates,
    resolvedBy: 'ai',
    reasoning,
    decidedAt: new Date().toISOString(),
  };
}

