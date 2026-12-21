import { Injectable } from '@angular/core';

import { ModuleHttpInterceptorRegistryService } from '../../../common/interceptors';
import { RouteRegistryService } from '../../../common/services';
import { ExampleUiCatalogService } from '../../../example-ui';
import { ecommerceAuthInterceptor } from '../services/ecommerce-auth.interceptor';
import { TM_ECOMMERCE_CATALOG_ENTRY } from '../example-ui/tm-ecommerce.example-ui';
import { TM_ECOMMERCE_ROUTES } from '../tm-ecommerce.routes';

// @intent Register tm-ecommerce routes, catalog card, and shopper Bearer interceptor.
export function registerTmEcommerceModule(): void {
  RouteRegistryService.getInstance().registerRoutes({
    moduleId: 'tm-ecommerce',
    priority: 60,
    routes: TM_ECOMMERCE_ROUTES
  });

  ExampleUiCatalogService.getInstance().register(TM_ECOMMERCE_CATALOG_ENTRY);

  ModuleHttpInterceptorRegistryService.registerInterceptor({
    id: 'tm-ecommerce-auth',
    interceptor: ecommerceAuthInterceptor
  });
}

registerTmEcommerceModule();

// @intent Keep tm-ecommerce startup contributions owned by this module.
@Injectable({
  providedIn: 'root'
})
export class TmEcommerceBootstrap {}

