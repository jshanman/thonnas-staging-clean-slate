import { Injectable } from '@angular/core';

import { RouteRegistryService } from '../../../common/services';
import { ExampleUiCatalogService } from '../../../example-ui';
import { TM_MQTT_CATALOG_ENTRY } from '../example-ui/tm-mqtt.example-ui';
import { TM_MQTT_ROUTES } from '../tm-mqtt.routes';

// @intent Register tm-mqtt routes and starter catalog metadata.
export function registerTmMqttModule(): void {
  RouteRegistryService.getInstance().registerRoutes({
    moduleId: 'tm-mqtt',
    priority: 70,
    routes: TM_MQTT_ROUTES
  });

  ExampleUiCatalogService.getInstance().register(TM_MQTT_CATALOG_ENTRY);
}

registerTmMqttModule();

// @intent Keep tm-mqtt startup contributions owned by this module.
@Injectable({
  providedIn: 'root'
})
export class TmMqttBootstrap {
}

