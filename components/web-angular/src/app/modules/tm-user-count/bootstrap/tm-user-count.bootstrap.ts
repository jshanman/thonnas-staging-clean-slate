import { Injectable } from '@angular/core';

import { RouteRegistryService } from '../../../common/services';
import { ExampleUiCatalogService } from '../../../example-ui';
import { TM_USER_COUNT_CATALOG_ENTRY } from '../example-ui/tm-user-count.example-ui';
import { TM_USER_COUNT_ROUTES } from '../tm-user-count.routes';

// @intent Register tm-user-count routes and starter catalog metadata.
export function registerTmUserCountModule(): void {
  RouteRegistryService.getInstance().registerRoutes({
    moduleId: 'tm-user-count',
    priority: 70,
    routes: TM_USER_COUNT_ROUTES
  });

  ExampleUiCatalogService.getInstance().register(TM_USER_COUNT_CATALOG_ENTRY);
}

registerTmUserCountModule();

// @intent Keep tm-user-count startup contributions owned by this module.
@Injectable({
  providedIn: 'root'
})
export class TmUserCountBootstrap {
}

