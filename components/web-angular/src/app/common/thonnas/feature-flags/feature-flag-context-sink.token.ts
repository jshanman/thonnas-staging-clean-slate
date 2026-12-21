import { InjectionToken } from '@angular/core';

// @intent Optional cross-module bridge from auth to feature flag context updates.
export interface IFeatureFlagContextSink {
  push(context: Record<string, unknown>): void;
}

export const FEATURE_FLAG_CONTEXT_SINK = new InjectionToken<IFeatureFlagContextSink>(
  'FEATURE_FLAG_CONTEXT_SINK'
);

