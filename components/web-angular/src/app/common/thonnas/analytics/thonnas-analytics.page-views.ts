import { inject, provideEnvironmentInitializer } from '@angular/core';
import type { EnvironmentProviders } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

import { THONNAS_CONTRACTS_ANALYTICS_IMPL } from './thonnas-analytics.tokens';

// @intent Send one contract page view per completed navigation, independent of vendor.
export function provideThonnasAnalyticsPageViews(): EnvironmentProviders {
  return provideEnvironmentInitializer(() => {
    const router = inject(Router);
    const analytics = inject(THONNAS_CONTRACTS_ANALYTICS_IMPL);
    let previousPath: string | undefined;

    router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe((e) => {
        const path = e.urlAfterRedirects.split('?')[0].split('#')[0] || '/';
        analytics.trackPageView({
          path,
          title: typeof document !== 'undefined' ? document.title : undefined,
          referrer: previousPath
        });
        previousPath = path;
      });
  });
}

