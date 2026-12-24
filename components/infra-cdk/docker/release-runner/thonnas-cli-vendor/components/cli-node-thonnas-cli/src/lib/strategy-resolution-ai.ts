/**
 * AI recommendation/auto-pick for ambiguous strategy resolution (FEAT-011).
 *
 * Delegates to the project's host AI provider (same mechanism
 * AIModuleWiringExtractor uses) rather than calling an external LLM API
 * directly. If no host provider is configured, callers must decide their own
 * fallback -- this module never throws for "no provider," it returns
 * undefined so tech mode can fall back to a plain candidate list and vibe
 * mode can fall back to a deterministic, honestly-labeled pick.
 */

import { HostAiProvider } from './ai-provider-host/host-ai-provider';
import { StrategyNeed } from '../config/resolution/strategy-requirement-resolver';

export interface AiStrategyRecommendation {
  /** The candidate instance key the AI picked, if its response parsed cleanly. */
  pick?: string;
  /** Always populated -- either the AI's stated reasoning, or the raw response if parsing failed. */
  reasoning: string;
}

const USE_CASE = 'strategy_resolution';

function buildPrompt(need: StrategyNeed, candidates: string[]): { system: string; user: string } {
  const system =
    'You are helping a developer pick which installed Thonnas component resolves an ambiguous ' +
    'strategy requirement for another component in their project. Respond in exactly this format, ' +
    'nothing else:\nRECOMMENDATION: <one candidate instance key, copied exactly from the list>\n' +
    'REASONING: <one or two sentences, plain language, comparing the candidates for this specific need>';
  const user =
    `Consumer: ${need.consumer}\n` +
    `Strategy: ${need.strategy}\n` +
    `Purpose: ${need.purpose}\n` +
    `Candidates: ${candidates.join(', ')}\n\n` +
    'Which candidate should resolve this, and why?';
  return { system, user };
}

function parseResponse(raw: string, candidates: string[]): AiStrategyRecommendation {
  const pickMatch = raw.match(/RECOMMENDATION:\s*(\S+)/i);
  const reasoningMatch = raw.match(/REASONING:\s*([\s\S]+)/i);
  const pick = pickMatch?.[1]?.trim();
  const validPick = pick && candidates.includes(pick) ? pick : undefined;
  const reasoning = reasoningMatch?.[1]?.trim() || raw.trim();
  return { pick: validPick, reasoning };
}

/**
 * Ask the host AI to recommend/pick a candidate. Returns undefined if no host
 * provider is configured for this project -- not an error, a fallback signal.
 */
export async function getAiStrategyRecommendation(
  projectRoot: string,
  need: StrategyNeed,
  candidates: string[],
): Promise<AiStrategyRecommendation | undefined> {
  const provider = await HostAiProvider.create(projectRoot, USE_CASE);
  if (!provider) {
    return undefined;
  }
  const { system, user } = buildPrompt(need, candidates);
  const raw = await provider.generate({ system, user, temperature: 0.2 });
  return parseResponse(raw, candidates);
}

