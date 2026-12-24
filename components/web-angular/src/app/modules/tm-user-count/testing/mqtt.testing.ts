import { Provider } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

import { MqttConnectionState, MqttEventService, MqttService, UserCountPayload } from '../../tm-mqtt';

// @intent Provide tm-user-count specs with local MQTT dependency mocks.
export function createMqttTestingProviders(): {
  providers: Provider[];
  mqttService: jasmine.SpyObj<MqttService>;
  mqttEventService: jasmine.SpyObj<MqttEventService>;
  connectionState$: BehaviorSubject<MqttConnectionState>;
  userCountEvents$: BehaviorSubject<UserCountPayload | null>;
} {
  const connectionState$ = new BehaviorSubject(MqttConnectionState.DISCONNECTED);
  const userCountEvents$ = new BehaviorSubject<UserCountPayload | null>(null);
  const mqttService = jasmine.createSpyObj<MqttService>('MqttService', ['connect'], {
    connectionState$
  });
  const mqttEventService = jasmine.createSpyObj<MqttEventService>('MqttEventService', [
    'getProcessingStats',
    'getCachedEvents',
    'clearEventCache',
    'getEventLog',
    'clearEventLog',
    'isProcessingEvents'
  ]);

  Object.defineProperty(mqttEventService, 'userCountEvents$', {
    get: () => userCountEvents$
  });
  mqttEventService.isProcessingEvents.and.returnValue(false);

  return {
    providers: [
      { provide: MqttService, useValue: mqttService },
      { provide: MqttEventService, useValue: mqttEventService }
    ],
    mqttService,
    mqttEventService,
    connectionState$,
    userCountEvents$
  };
}

export { MqttConnectionState };
export type { UserCountPayload };

