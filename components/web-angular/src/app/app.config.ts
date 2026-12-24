import './bootstrap/installed-modules';

import { ApplicationConfig, ErrorHandler, importProvidersFrom } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors, HttpClient } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateLoader } from '@ngx-translate/core';

import { routes } from './app.routes';
import { errorInterceptor, loadingInterceptor, moduleHttpInterceptorBridge } from './common/interceptors';
import { createTranslateLoader } from './common/i18n';
import { ModuleErrorHandlerBridge, provideModuleGlobalOutlets } from './common/services';
import { provideFeatureFlagContextSink } from './common/thonnas/feature-flags';
import { provideThonnasAnalytics, provideThonnasAnalyticsPageViews } from './common/thonnas/analytics';
import { provideThonnasUiNotifications } from './common/thonnas/ui-notifications';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    provideHttpClient(
      withInterceptors([moduleHttpInterceptorBridge, errorInterceptor, loadingInterceptor])
    ),
    provideAnimations(),
    importProvidersFrom(
      TranslateModule.forRoot({
        loader: {
          provide: TranslateLoader,
          useFactory: createTranslateLoader,
          deps: [HttpClient]
        },
        fallbackLang: 'en'
      })
    ),
    {
      provide: ErrorHandler,
      useClass: ModuleErrorHandlerBridge
    },
    ...provideThonnasUiNotifications(),
    ...provideThonnasAnalytics(),
    provideThonnasAnalyticsPageViews(),
    ...provideFeatureFlagContextSink(),
    ...provideModuleGlobalOutlets()
  ]
};

