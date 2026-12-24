// @intent Mirror the portable ThonnasAnalytics contract for Angular DI consumers.
export const THONNAS_ANALYTICS_NAME_RE = /^[a-z][a-z0-9_]{0,39}$/;

export type ThonnasAnalyticsParams = Record<string, string | number | boolean>;

// @intent Describe a navigation view without leaking router types.
export interface ThonnasAnalyticsPageView {
  path: string;
  title?: string;
  referrer?: string;
}

// @intent Let a consent UI gate measurement without knowing the vendor.
export interface ThonnasAnalyticsConsent {
  analytics: boolean;
  advertising?: boolean;
}

// @intent Define the standard frontend analytics port used by web modules (strategy analytics.frontend).
export interface ThonnasAnalytics {
  trackEvent(name: string, params?: ThonnasAnalyticsParams): void;
  trackPageView(view: ThonnasAnalyticsPageView): void;
  identify(userId: string | null): void;
  setUserProperties(props: ThonnasAnalyticsParams): void;
  setConsent(consent: ThonnasAnalyticsConsent): void;
  reset(): void;
}

