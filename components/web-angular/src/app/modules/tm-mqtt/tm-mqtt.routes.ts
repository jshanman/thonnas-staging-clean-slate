import { Routes } from '@angular/router';

// @intent Declare module-owned routes without shell references.
export const TM_MQTT_ROUTES: Routes = [
  {
    path: 'tm-mqtt',
    loadComponent: () => import('./example-ui/mqtt-demo/mqtt-demo.component')
      .then((m) => m.MqttDemoComponent)
  }
];

