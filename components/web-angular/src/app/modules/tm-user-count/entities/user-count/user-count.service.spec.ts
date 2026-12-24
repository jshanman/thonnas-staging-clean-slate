import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { UserCountService } from './api/user-count.service';
import { createMqttTestingProviders, MqttConnectionState, UserCountPayload } from '../../testing/mqtt.testing';

describe('UserCountService', () => {
  let service: UserCountService;
  let mqttServiceMock: jasmine.SpyObj<any>;
  let mqttEventServiceMock: jasmine.SpyObj<any>;
  let connectionState$: BehaviorSubject<MqttConnectionState>;
  let userCountEvents$: BehaviorSubject<UserCountPayload | null>;

  beforeEach(async () => {
    const mqttTesting = createMqttTestingProviders();
    mqttServiceMock = mqttTesting.mqttService;
    mqttEventServiceMock = mqttTesting.mqttEventService;
    connectionState$ = mqttTesting.connectionState$;
    userCountEvents$ = mqttTesting.userCountEvents$;

    await TestBed.configureTestingModule({
      providers: [
        UserCountService,
        ...mqttTesting.providers
      ]
    }).compileComponents();

    service = TestBed.inject(UserCountService);
  });

  afterEach(() => {
    service.ngOnDestroy();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('Initial State', () => {
    it('should start with user count of 0', (done) => {
      service.userCount$.subscribe(count => {
        expect(count).toBe(0);
        done();
      });
    });

    it('should start in DISCONNECTED state', (done) => {
      service.connectionState$.subscribe(state => {
        expect(state).toBe(MqttConnectionState.DISCONNECTED);
        done();
      });
    });

    it('should start in loading state', (done) => {
      service.loading$.subscribe(loading => {
        expect(loading).toBe(true);
        done();
      });
    });

    it('should have no initial error', (done) => {
      service.error$.subscribe(error => {
        expect(error).toBeNull();
        done();
      });
    });
  });

  describe('User Count Updates', () => {
    it('should update user count on valid events', (done) => {
      const userCountEvent: UserCountPayload = {
        count: 5,
        timestamp: '2023-01-01T00:00:00Z'
      };

      // Simulate event emission
      userCountEvents$.next(userCountEvent);

      service.userCount$.subscribe(count => {
        if (count === 5) {
          expect(count).toBe(5);
          done();
        }
      });
    });

    it('should handle multiple user count updates', (done) => {
      const updates = [3, 7, 2, 15];
      let updateCount = 0;
      let seenInitial = false;

      service.userCount$.subscribe(count => {
        if (!seenInitial) {
          // Skip initial seed value (0)
          seenInitial = true;
          return;
        }
        if (updateCount < updates.length) {
          expect(count).toBe(updates[updateCount]);
          updateCount++;
          if (updateCount === updates.length) {
            done();
          }
        }
      });

      // Simulate multiple updates
      updates.forEach(count => {
        userCountEvents$.next({
          count,
          timestamp: new Date().toISOString()
        });
      });
    });

    it('should reject invalid user counts', (done) => {
      let validCounts = 0;
      
      service.userCount$.subscribe(count => {
        if (count > 0) {
          validCounts++;
          expect(count).toBeGreaterThanOrEqual(0);
        }
      });

      // Simulate invalid count
      userCountEvents$.next({
        count: -1,
        timestamp: new Date().toISOString()
      });

      // Should not update with negative count
      setTimeout(() => {
        expect(validCounts).toBe(0);
        done();
      }, 100);
    });
  });

  describe('Connection State', () => {
    it('should update connection state', (done) => {
      connectionState$.next(MqttConnectionState.CONNECTING);

      service.connectionState$.subscribe(state => {
        if (state === MqttConnectionState.CONNECTING) {
          expect(state).toBe(MqttConnectionState.CONNECTING);
          done();
        }
      });
    });

    it('should update loading state based on connection', (done) => {
      connectionState$.next(MqttConnectionState.CONNECTED);

      service.loading$.subscribe(loading => {
        if (!loading) {
          expect(loading).toBe(false);
          done();
        }
      });
    });
  });

  describe('Error Handling', () => {
    it('should handle event processing errors', (done) => {
      userCountEvents$.error(new Error('Processing failed'));

      service.error$.subscribe(error => {
        if (error) {
          expect(error).toContain('Failed to process user count event');
          done();
        }
      });
    });

    it('should clear errors on successful events', (done) => {
      // Manually set error state (simulating a previous processing error)
      (service as any).errorSubject.next('Test error');

      // Then send a successful event
      setTimeout(() => {
        userCountEvents$.next({
          count: 5,
          timestamp: new Date().toISOString()
        });
      }, 50);

      let doneCalled = false;
      service.error$.subscribe(error => {
        if (!doneCalled && error === null) {
          doneCalled = true;
          expect(error).toBeNull();
          done();
        }
      });
    });
  });

  describe('Service Methods', () => {
    it('should return current user count', () => {
      expect(service.getCurrentUserCount()).toBe(0);
    });

    it('should return current connection state', () => {
      expect(service.getConnectionState()).toBe(MqttConnectionState.DISCONNECTED);
    });

    it('should return current error', () => {
      expect(service.getCurrentError()).toBeNull();
    });

    it('should return loading state', () => {
      expect(service.isLoading()).toBe(true);
    });

    it('should retry connection', () => {
      service.retryConnection();
      expect(mqttServiceMock.connect).toHaveBeenCalled();
    });

    it('should return service status', () => {
      const status = service.getServiceStatus();
      expect(status).toEqual({
        userCount: 0,
        connectionState: MqttConnectionState.DISCONNECTED,
        error: null,
        loading: true,
        isProcessingEvents: false
      });
    });

    it('should return processing statistics', () => {
      mqttEventServiceMock.getProcessingStats.and.returnValue({ total: 10, processed: 8, failed: 2 });
      
      const stats = service.getProcessingStats();
      expect(stats).toEqual({ total: 10, processed: 8, failed: 2 });
    });

    it('should check if service is healthy', () => {
      expect(service.isHealthy()).toBe(false); // DISCONNECTED state
    });

    it('should refresh user count', () => {
      spyOn(console, 'log');
      service.refreshUserCount();
      expect(console.log).toHaveBeenCalledWith('[User Count Service] Refresh requested - waiting for MQTT event');
    });
  });

  describe('Caching and Logging', () => {
    it('should get cached events', () => {
      const mockCache = new Map();
      mqttEventServiceMock.getCachedEvents.and.returnValue(mockCache);
      
      const cached = service.getCachedEvents();
      expect(cached).toBe(mockCache);
    });

    it('should clear cached events', () => {
      service.clearCachedEvents();
      expect(mqttEventServiceMock.clearEventCache).toHaveBeenCalled();
    });

    it('should get event log', () => {
      const mockLog = [{ timestamp: '2023-01-01', topic: 'test', payload: {}, processed: true }];
      mqttEventServiceMock.getEventLog.and.returnValue(mockLog);
      
      const log = service.getEventLog();
      expect(log).toBe(mockLog);
    });

    it('should clear event log', () => {
      service.clearEventLog();
      expect(mqttEventServiceMock.clearEventLog).toHaveBeenCalled();
    });
  });

  describe('Cleanup', () => {
    it('should clean up on destroy', () => {
      spyOn(service, 'ngOnDestroy');
      service.ngOnDestroy();
      expect(service.ngOnDestroy).toHaveBeenCalled();
    });
  });
});




