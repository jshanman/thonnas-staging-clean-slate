import type { Provider } from '@angular/core';

import { getThonnasUiNotificationsProvidersImpl } from './thonnas-ui-notifications.impl';
import { THONNAS_UI_NOTIFICATIONS_PROVIDERS_NOOP } from './thonnas-ui-notifications.noop';

// @intent Resolve UI notifications through IMPL wiring or noop fallback.
export function provideThonnasUiNotifications(): Provider[] {
  const resolvedUiNotificationProviders =
    getThonnasUiNotificationsProvidersImpl() ?? THONNAS_UI_NOTIFICATIONS_PROVIDERS_NOOP;

  return [...resolvedUiNotificationProviders];
}

