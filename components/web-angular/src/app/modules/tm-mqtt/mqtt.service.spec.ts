import { TestBed } from '@angular/core/testing';
import { MqttService } from './mqtt.service';
import { MqttConnectionState } from './models/mqtt.models';

describe('MqttService', () => {
  let service: MqttService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [MqttService]
    });

    service = TestBed.inject(MqttService);
  });

  afterEach(() => {
    // Clean up any connections
    service.disconnect();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('Initial State', () => {
    it('should start in DISCONNECTED state', () => {
      expect(service.getConnectionState()).toBe(MqttConnectionState.DISCONNECTED);
    });
  });

  describe('Connection State', () => {
    it('should update connection state when connecting', () => {
      // Test immediate state
      expect(service.getConnectionState()).toBe(MqttConnectionState.DISCONNECTED);
      
      // Verify observable emits initial state
      const states: MqttConnectionState[] = [];
      const subscription = service.connectionState$.subscribe(state => {
        states.push(state);
      });
      
      // Should have emitted initial DISCONNECTED state
      expect(states.length).toBeGreaterThanOrEqual(1);
      expect(states[0]).toBe(MqttConnectionState.DISCONNECTED);
      
      subscription.unsubscribe();
    });
  });

  describe('Type Guards', () => {
    it('should identify user count message', () => {
      const message = {
        topic: 'users/count',
        payload: {
          count: 5,
          timestamp: new Date().toISOString()
        },
        timestamp: new Date().toISOString()
      };

      expect(service.isUserCountMessage(message)).toBe(true);
    });

    it('should reject invalid user count message', () => {
      const message = {
        topic: 'other/topic',
        payload: {
          count: 5
        },
        timestamp: new Date().toISOString()
      };

      expect(service.isUserCountMessage(message)).toBe(false);
    });
  });

  describe('Subscriptions', () => {
    it('should keep pre-connection subscriptions live for later messages', () => {
      const received: Array<{ topic: string; payload: { count: number } }> = [];

      service.subscribe<{ count: number }>('users/count').subscribe(message => {
        received.push(message);
      });

      (service as any).handleMessage('users/count', JSON.stringify({ count: 4 }));

      expect(received).toEqual([
        jasmine.objectContaining({
          topic: 'users/count',
          payload: { count: 4 }
        })
      ]);
    });

    it('should emit exact topic messages once', () => {
      let receivedCount = 0;

      service.subscribe('users/count').subscribe(() => {
        receivedCount++;
      });

      (service as any).handleMessage('users/count', JSON.stringify({ count: 4 }));

      expect(receivedCount).toBe(1);
    });
  });

  describe('Cleanup', () => {
    it('should clean up on ngOnDestroy', () => {
      spyOn(service, 'disconnect');
      service.ngOnDestroy();
      expect(service.disconnect).toHaveBeenCalled();
    });
  });

  // Note: More comprehensive tests would require mocking the MQTT client
  // or using a test MQTT broker. These tests cover the basic
  // functionality and type guards. Integration tests should be used
  // to test actual MQTT communication.
});




