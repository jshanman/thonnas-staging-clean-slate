import { Injectable } from '@angular/core';

import type {
  ThonnasAnalytics,
  ThonnasAnalyticsConsent,
  ThonnasAnalyticsPageView,
  ThonnasAnalyticsParams
} from './thonnas-analytics.types';

// @intent Default silent analytics adapter until an analytics module is bound.
@Injectable({
  providedIn: 'root'
})
export class NoopAnalyticsThonnasAdapter implements ThonnasAnalytics {
  trackEvent(_name: string, _params?: ThonnasAnalyticsParams): void {
    return;
  }

  trackPageView(_view: ThonnasAnalyticsPageView): void {
    return;
  }

  identify(_userId: string | null): void {
    return;
  }

  setUserProperties(_props: ThonnasAnalyticsParams): void {
    return;
  }

  setConsent(_consent: ThonnasAnalyticsConsent): void {
    return;
  }

  reset(): void {
    return;
  }
}

