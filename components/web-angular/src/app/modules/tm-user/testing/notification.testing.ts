import { Provider } from '@angular/core';

import {
  THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL,
  type ThonnasUiNotifications
} from '../../../common/thonnas/ui-notifications';

// @intent Provide tm-user specs with a local notification dependency mock.
export function createNotificationTestingProvider(): {
  provider: Provider;
  notificationService: jasmine.SpyObj<ThonnasUiNotifications>;
} {
  const notificationService = jasmine.createSpyObj<ThonnasUiNotifications>(
    'ThonnasUiNotifications',
    ['notify', 'showSuccess', 'showError', 'showWarning', 'showInfo']
  );

  return {
    provider: { provide: THONNAS_CONTRACTS_UI_NOTIFICATIONS_IMPL, useValue: notificationService },
    notificationService
  };
}

