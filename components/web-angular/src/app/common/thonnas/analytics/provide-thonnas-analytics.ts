import type { Provider } from '@angular/core';

import { getThonnasAnalyticsProvidersImpl } from './thonnas-analytics.impl';
import { THONNAS_ANALYTICS_PROVIDERS_NOOP } from './thonnas-analytics.noop';

// @intent Resolve analytics through IMPL wiring or noop fallback.
export function provideThonnasAnalytics(): Provider[] {
  const resolved = getThonnasAnalyticsProvidersImpl() ?? THONNAS_ANALYTICS_PROVIDERS_NOOP;
  return [...resolved];
}

