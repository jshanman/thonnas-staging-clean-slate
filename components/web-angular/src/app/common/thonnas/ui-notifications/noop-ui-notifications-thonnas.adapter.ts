import { Injectable } from '@angular/core';

import type {
  ThonnasUiNotificationOptions,
  ThonnasUiNotifications
} from './thonnas-ui-notifications.types';

// @intent Default silent UI notification adapter until a toast module is bound.
@Injectable({
  providedIn: 'root'
})
export class NoopUiNotificationsThonnasAdapter implements ThonnasUiNotifications {
  notify(_options: ThonnasUiNotificationOptions): void {
    return;
  }

  showSuccess(_message: string, _durationMs?: number): void {
    return;
  }

  showError(_message: string, _durationMs?: number): void {
    return;
  }

  showWarning(_message: string, _durationMs?: number): void {
    return;
  }

  showInfo(_message: string, _durationMs?: number): void {
    return;
  }
}

