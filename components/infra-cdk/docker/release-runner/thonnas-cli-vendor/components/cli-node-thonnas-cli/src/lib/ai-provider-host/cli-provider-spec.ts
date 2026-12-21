/**
 * Map CLI `--ai-provider` strings onto host provider-lib keys + optional model.
 *
 * Commander defaults `--ai-provider` to `cursor` on `module install`, so that
 * value must not override a project’s configured host provider. Explicit
 * `ollama-<model>` specs (used by live-merge E2E) do override.
 */

import { isInlineAiProviderSpec } from '../install-inline-merge';

export interface ParsedCliAiProviderSpec {
  inline: boolean;
  /** Host lib key when the flag should override project prefs/sentinel. */
  providerOverride?: string;
  /** Model pin parsed from `ollama-<model>` specs. */
  model?: string;
}

const DEFAULT_NO_OVERRIDE = new Set(['cursor', '']);

// @intent Parse --ai-provider into host lib override + optional model pin
export function parseCliAiProviderSpec(spec: string | undefined): ParsedCliAiProviderSpec {
  const raw = typeof spec === 'string' ? spec.trim() : '';
  if (!raw) {
    return { inline: false };
  }
  if (isInlineAiProviderSpec(raw)) {
    return { inline: true };
  }

  const lower = raw.toLowerCase();
  if (DEFAULT_NO_OVERRIDE.has(lower)) {
    return { inline: false };
  }

  if (lower.startsWith('ai-provider-')) {
    return { inline: false, providerOverride: lower };
  }
  if (lower === 'mock') {
    return { inline: false, providerOverride: 'ai-provider-mock' };
  }
  if (lower === 'ollama') {
    return { inline: false, providerOverride: 'ai-provider-ollama' };
  }
  if (lower.startsWith('ollama-')) {
    const model = raw.slice('ollama-'.length).trim();
    return {
      inline: false,
      providerOverride: 'ai-provider-ollama',
      ...(model ? { model } : {}),
    };
  }
  if (lower === 'claude' || lower.startsWith('claude-')) {
    return { inline: false, providerOverride: 'ai-provider-claude' };
  }

  return { inline: false };
}

