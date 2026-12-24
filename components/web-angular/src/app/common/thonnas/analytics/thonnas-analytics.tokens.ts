import { InjectionToken } from '@angular/core';

import type { ThonnasAnalytics } from './thonnas-analytics.types';

// @intent Own DI symbol for the standard Thonnas analytics contract.
export const THONNAS_CONTRACTS_ANALYTICS_IMPL =
  new InjectionToken<ThonnasAnalytics>('THONNAS_CONTRACTS_ANALYTICS_IMPL');

