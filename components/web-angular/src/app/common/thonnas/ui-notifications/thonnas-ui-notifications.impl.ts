import type { Provider } from '@angular/core';

/**
 * IMPL hook for `provideThonnasUiNotifications`.
 *
 * Bare web-angular components keep this registry empty so the provider resolves
 * to the noop adapter. Installed modules register providers from their allowed
 * side-effect bootstrap path.
 */
let registeredProviders: Provider[] | undefined;

// @intent Let installed modules bind a concrete UI notifications adapter.
export function registerThonnasUiNotificationsProviders(providers: Provider[]): void {
  registeredProviders = providers;
}

export function getThonnasUiNotificationsProvidersImpl(): Provider[] | undefined {
  return registeredProviders;
}

export const THONNAS_UI_NOTIFICATIONS_PROVIDERS_IMPL: Provider[] | undefined = undefined;

