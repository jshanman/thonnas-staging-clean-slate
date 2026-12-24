import { Injectable } from '@angular/core';

/**
 * Service wrapper for window.location operations.
 * This abstraction makes window.location testable by allowing it to be mocked in unit tests.
 */
@Injectable({
  providedIn: 'root'
})
export class WindowLocationService {
  /**
   * Reload the current page
   */
  reload(): void {
    window.location.reload();
  }

  /**
   * Navigate to a new URL
   */
  setHref(url: string): void {
    window.location.href = url;
  }

  /**
   * Get the current URL
   */
  getHref(): string {
    return window.location.href;
  }

  /**
   * Navigate to a new URL using assign
   */
  assign(url: string): void {
    window.location.assign(url);
  }

  /**
   * Replace the current URL in history
   */
  replace(url: string): void {
    window.location.replace(url);
  }
}


