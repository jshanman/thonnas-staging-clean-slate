import { InjectionToken } from '@angular/core';

import type { ThonnasUiNotifications } from './thonnas-ui-notifications.types';

// @intent Own DI symbol for the standard Thonnas UI notifications contract.
export const THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL =
  new InjectionToken<ThonnasUiNotifications>('THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL');

