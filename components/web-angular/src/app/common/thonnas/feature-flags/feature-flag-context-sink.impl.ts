import type { Provider } from '@angular/core';

/**
 * IMPL hook for optional feature-flag context bridging.
 *
 * Bare web-angular shells keep this registry empty. tm-feature-flags registers
 * its sink when installed.
 */
let registeredProviders: Provider[] | undefined;

// @intent Let tm-feature-flags bind FeatureFlagContextSink without tm-user importing it.
export function registerFeatureFlagContextSinkProviders(providers: Provider[]): void {
  registeredProviders = providers;
}

export function getFeatureFlagContextSinkProvidersImpl(): Provider[] | undefined {
  return registeredProviders;
}

