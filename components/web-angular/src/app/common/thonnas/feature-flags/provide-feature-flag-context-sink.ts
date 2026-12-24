import type { Provider } from '@angular/core';

import { getFeatureFlagContextSinkProvidersImpl } from './feature-flag-context-sink.impl';

// @intent Resolve optional feature-flag context bridge from installed module wiring.
export function provideFeatureFlagContextSink(): Provider[] {
  return [...(getFeatureFlagContextSinkProvidersImpl() ?? [])];
}

