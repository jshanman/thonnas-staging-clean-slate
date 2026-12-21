import type { Provider } from '@angular/core';

/**
 * IMPL hook for `provideThonnasAnalytics`.
 *
 * Bare web-angular components keep this registry empty so the provider resolves
 * to the noop adapter. Installed modules (strategy `analytics.frontend`) register
 * providers from their side-effect bootstrap.
 */
let registeredProviders: Provider[] | undefined;

// @intent Let installed modules bind a concrete analytics adapter.
export function registerThonnasAnalyticsProviders(providers: Provider[] | undefined): void {
  registeredProviders = providers;
}

export function getThonnasAnalyticsProvidersImpl(): Provider[] | undefined {
  return registeredProviders;
}

