// @intent Mirror portable UI notification contract for Angular DI consumers.
export type ThonnasUiNotificationLevel = 'success' | 'error' | 'warning' | 'info';

// @intent Carry framework-neutral toast payloads between feature modules and adapters.
export interface ThonnasUiNotificationOptions {
  message: string;
  level?: ThonnasUiNotificationLevel;
  durationMs?: number;
}

// @intent Define the standard frontend notification port used by web modules.
export interface ThonnasUiNotifications {
  notify(options: ThonnasUiNotificationOptions): void;
  showSuccess(message: string, durationMs?: number): void;
  showError(message: string, durationMs?: number): void;
  showWarning(message: string, durationMs?: number): void;
  showInfo(message: string, durationMs?: number): void;
}

