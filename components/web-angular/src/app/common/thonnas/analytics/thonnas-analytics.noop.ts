import type { Provider } from '@angular/core';

import { NoopAnalyticsThonnasAdapter } from './noop-analytics-thonnas.adapter';
import { THONNAS_CONTRACTS_ANALYTICS_IMPL } from './thonnas-analytics.tokens';

// @intent Default noop analytics for standalone component extracts.
export const THONNAS_ANALYTICS_PROVIDERS_NOOP: Provider[] = [
  NoopAnalyticsThonnasAdapter,
  {
    provide: THONNAS_CONTRACTS_ANALYTICS_IMPL,
    useExisting: NoopAnalyticsThonnasAdapter
  }
];

