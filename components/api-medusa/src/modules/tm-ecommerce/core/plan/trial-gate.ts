import type { FeatureFlagPort } from '@thonnas/contracts';

// @usecase MonetizationFeatureGate@1.0.0
// @intent A first plan trial is refused while its feature is off; the same trial started again is the idempotent restart of one that exists (AC-3.3, AC-8.5).
// The gate asks the `FeatureFlagPort` the project supplies (R-4): the core knows a flag KEY and a default, never the project's `MonetizationFeature` names.

export interface TrialGateConfig {
  /** The flag the project decides the trial feature with. */
  flagKey: string;
  /** What the gate does when the flag cannot be read (the project's launch default). */
  defaultEnabled: boolean;
}

export class FeatureUnavailableError extends Error {
  readonly code = 'feature_unavailable' as const;
  constructor(readonly feature: string) {
    super(`feature_unavailable: ${feature}`);
    this.name = 'FeatureUnavailableError';
  }
}

export interface TrialGate {
  assertNewTrialAllowed(trialExists: boolean): Promise<void>;
}

export function createTrialGate(flags: FeatureFlagPort, config: TrialGateConfig): TrialGate {
  return {
    async assertNewTrialAllowed(trialExists) {
      if (trialExists) return;
      // a flag port that cannot answer never blocks or breaks the start: the project's launch default decides (the marketplace gate reader never threw either)
      let enabled = config.defaultEnabled;
      try {
        enabled = await flags.getBooleanValue(config.flagKey, config.defaultEnabled);
      } catch {
        /* keep the default */
      }
      if (!enabled) throw new FeatureUnavailableError(config.flagKey);
    },
  };
}

