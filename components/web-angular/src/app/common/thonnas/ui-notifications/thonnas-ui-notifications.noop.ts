import type { Provider } from '@angular/core';

import { NoopUiNotificationsThonnasAdapter } from './noop-ui-notifications-thonnas.adapter';
import { THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL } from './thonnas-ui-notifications.tokens';

/**
 * Default noop UI notifications contract.
 */
// @intent Default noop UI notifications for standalone component extracts.
export const THONNAS_UI_NOTIFICATIONS_PROVIDERS_NOOP: Provider[] = [
  NoopUiNotificationsThonnasAdapter,
  {
    provide: THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL,
    useExisting: NoopUiNotificationsThonnasAdapter
  }
];

