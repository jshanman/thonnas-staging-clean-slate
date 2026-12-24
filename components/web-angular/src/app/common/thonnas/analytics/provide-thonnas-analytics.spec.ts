import { TestBed } from '@angular/core/testing';

import {
  NoopAnalyticsThonnasAdapter,
  THONNAS_CONTRACTS_ANALYTICS_IMPL,
  provideThonnasAnalytics,
  registerThonnasAnalyticsProviders,
  type ThonnasAnalytics
} from './index';

describe('provideThonnasAnalytics', () => {
  afterEach(() => registerThonnasAnalyticsProviders(undefined));

  it('falls back to the noop adapter when no module is bound', () => {
    TestBed.configureTestingModule({ providers: [...provideThonnasAnalytics()] });
    const analytics = TestBed.inject(THONNAS_CONTRACTS_ANALYTICS_IMPL);
    expect(analytics).toBeInstanceOf(NoopAnalyticsThonnasAdapter);
    expect(() => analytics.trackEvent('sign_up')).not.toThrow();
  });

  it('uses providers registered by an installed module', () => {
    const calls: string[] = [];
    const fake: ThonnasAnalytics = {
      trackEvent: (n) => void calls.push(n),
      trackPageView: () => undefined,
      identify: () => undefined,
      setUserProperties: () => undefined,
      setConsent: () => undefined,
      reset: () => undefined
    };
    registerThonnasAnalyticsProviders([{ provide: THONNAS_CONTRACTS_ANALYTICS_IMPL, useValue: fake }]);
    TestBed.configureTestingModule({ providers: [...provideThonnasAnalytics()] });
    TestBed.inject(THONNAS_CONTRACTS_ANALYTICS_IMPL).trackEvent('cta_click');
    expect(calls).toEqual(['cta_click']);
  });
});

