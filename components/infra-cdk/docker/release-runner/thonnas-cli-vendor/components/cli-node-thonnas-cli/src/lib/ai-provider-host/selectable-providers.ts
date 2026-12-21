/**
 * Host AI Provider — selectable provider seam
 *
 * The ONE place the CLI hardcodes provider identities, used by `thonnas init` to
 * present a selection list. This is intentionally a thin, replaceable seam: a
 * future marketplace lookup will supply the same `SelectableAiProvider[]` shape
 * with zero changes to callers. It contains identifiers only — no provider runtime
 * logic, transport, or model names — so the CLI stays provider-agnostic everywhere
 * else.
 */

export interface SelectableAiProvider {
  /** Provider lib key (matches the installed lib key / ai-ready provider). */
  key: string;
  /** Package name to download/install. */
  package: string;
  /** Friendly label shown during selection. */
  display_name: string;
}

// @intent Return the hardcoded selectable provider list (marketplace seam)
export function getSelectableAiProviders(): SelectableAiProvider[] {
  return [
    {
      key: 'ai-provider-ollama',
      package: '@thonnas/ai-provider-ollama',
      display_name: 'Ollama (local models)',
    },
    {
      key: 'ai-provider-cursor',
      package: '@thonnas/ai-provider-cursor',
      display_name: 'Cursor',
    },
    {
      key: 'ai-provider-claude',
      package: '@thonnas/ai-provider-claude',
      display_name: 'Claude (Anthropic)',
    },
  ];
}

