import { Inject, Injectable, Optional } from '@angular/core';
import { Subscription } from 'rxjs';

import { ModuleHttpInterceptorRegistryService } from '../../../common/interceptors/module-http-interceptor-registry';
import { RouteRegistryService } from '../../../common/services';
import {
  FEATURE_FLAG_CONTEXT_SINK,
  type IFeatureFlagContextSink,
} from '../../../common/thonnas/feature-flags';
import { ExampleUiCatalogService } from '../../../example-ui';
import { environment } from '../../../../environments/environment';
import { authInterceptor, AuthService } from '../auth';
import { TM_USER_CATALOG_ENTRY } from '../example-ui/tm-user.example-ui';
import { TM_USER_AUTH_ROUTES, TM_USER_ROUTES } from '../tm-user.routes';
import { User } from '../entities/user/model/user.model';

// @intent Register tm-user startup contributions from module-owned wiring.
export function registerTmUserModule(): void {
  RouteRegistryService.getInstance().registerRoutes({
    moduleId: 'tm-user-auth',
    priority: 10,
    routes: TM_USER_AUTH_ROUTES
  });

  RouteRegistryService.getInstance().registerRoutes({
    moduleId: 'tm-user',
    priority: 50,
    routes: TM_USER_ROUTES
  });

  ExampleUiCatalogService.getInstance().register(TM_USER_CATALOG_ENTRY);

  ModuleHttpInterceptorRegistryService.registerInterceptor({
    id: 'tm-user.auth',
    interceptor: authInterceptor
  });
}

registerTmUserModule();

// @intent Bridge auth context to optional feature flag integrations.
@Injectable({
  providedIn: 'root'
})
export class TmUserBootstrap {
  private contextSubscription?: Subscription;

  constructor(
    authService: AuthService,
    @Optional() @Inject(FEATURE_FLAG_CONTEXT_SINK) featureFlagContextSink: IFeatureFlagContextSink | null
  ) {
    if (!featureFlagContextSink) {
      return;
    }

    this.contextSubscription = authService.currentUser$.subscribe((user: User | null) => {
      featureFlagContextSink.push(this.toFeatureFlagContext(user));
    });
  }

  disposeForTests(): void {
    this.contextSubscription?.unsubscribe();
  }

  private toFeatureFlagContext(user: User | null): Record<string, unknown> {
    if (!user) {
      return {
        userId: 'anonymous',
        appVersion: environment.version
      };
    }

    return {
      userId: user.id,
      email: user.email,
      role: 'user',
      createdAt: user.createdAt ? new Date(user.createdAt) : undefined,
      appVersion: environment.version
    };
  }
}

