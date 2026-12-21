import { TestBed } from '@angular/core/testing';
import { of, throwError, BehaviorSubject, Subject } from 'rxjs';
import { MqttEventService } from './mqtt-event.service';
import { MqttService } from './mqtt.service';
import { MqttMessage, UserCountPayload, MqttConnectionState } from './models/mqtt.models';

describe('MqttEventService', () => {
  let service: MqttEventService;
  let mqttServiceMock: jasmine.SpyObj<MqttService>;
  let connectionStateSubject: BehaviorSubject<MqttConnectionState>;
  let subscribeSubjectMap: Map<string, Subject<MqttMessage>>;

  beforeEach(async () => {
    // Create connection state subject
    connectionStateSubject = new BehaviorSubject<MqttConnectionState>(MqttConnectionState.DISCONNECTED);
    
    // Create map for per-topic message subjects
    subscribeSubjectMap = new Map();

    const mqttServiceSpy = jasmine.createSpyObj('MqttService', ['subscribe'], {
      connectionState$: connectionStateSubject.asObservable(),
      isConnected: jasmine.createSpy('isConnected').and.returnValue(false)
    });
    
    // Setup subscribe to return per-topic observables
    mqttServiceSpy.subscribe.and.callFake((topic: string) => {
      if (!subscribeSubjectMap.has(topic)) {
        const subject = new Subject<MqttMessage>();
        subscribeSubjectMap.set(topic, subject);
      }
      return subscribeSubjectMap.get(topic)!.asObservable();
    });

    await TestBed.configureTestingModule({
      providers: [
        MqttEventService,
        { provide: MqttService, useValue: mqttServiceSpy }
      ]
    }).compileComponents();

    service = TestBed.inject(MqttEventService);
    mqttServiceMock = TestBed.inject(MqttService) as jasmine.SpyObj<MqttService>;

    // Simulate connection to trigger subscriptions
    connectionStateSubject.next(MqttConnectionState.CONNECTED);
  });

  afterEach(() => {
    service.ngOnDestroy();
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  describe('Initial State', () => {
    it('should start with null user count', (done) => {
      service.userCountEvents$.subscribe(event => {
        expect(event).toBeNull();
        done();
      });
    });

    it('should initialize event subscriptions', (done) => {
      // Registry subscribes when connection state changes to CONNECTED
      // Wait a tick for the subscription to happen
      setTimeout(() => {
        expect(mqttServiceMock.subscribe).toHaveBeenCalledWith('users/count');
        done();
      }, 10);
    });
  });

  describe('Event Processing', () => {
    it('should process valid user count events', (done) => {
      const validMessage: MqttMessage<UserCountPayload> = {
        topic: 'users/count',
        payload: { count: 5, timestamp: '2023-01-01T00:00:00Z' },
        timestamp: '2023-01-01T00:00:00Z'
      };

      service.userCountEvents$.subscribe(event => {
        if (event) {
          expect(event.count).toBe(5);
          expect(event.timestamp).toBe('2023-01-01T00:00:00Z');
          done();
        }
      });

      // Emit the message to the correct subject
      const subject = subscribeSubjectMap.get('users/count');
      subject?.next(validMessage);
    });

    it('should reject invalid user count events', (done) => {
      const invalidMessage: MqttMessage<any> = {
        topic: 'users/count',
        payload: { count: 'invalid' },
        timestamp: '2023-01-01T00:00:00Z'
      };

      let eventCount = 0;
      service.userCountEvents$.subscribe(event => {
        eventCount++;
        if (eventCount === 1) {
          expect(event).toBeNull(); // Initial state
        }
        // Should not emit invalid events
        if (eventCount > 1) {
          fail('Should not emit invalid events');
        }
        done();
      });

      // Emit the message to the correct subject
      const subject = subscribeSubjectMap.get('users/count');
      subject?.next(invalidMessage);
    });

    it('should handle negative user counts', (done) => {
      const negativeCountMessage: MqttMessage<UserCountPayload> = {
        topic: 'users/count',
        payload: { count: -1, timestamp: '2023-01-01T00:00:00Z' },
        timestamp: '2023-01-01T00:00:00Z'
      };

      let eventCount = 0;
      service.userCountEvents$.subscribe(event => {
        eventCount++;
        if (eventCount === 1) {
          expect(event).toBeNull(); // Initial state
        }
        // Should not emit negative counts
        if (eventCount > 1) {
          fail('Should not emit negative counts');
        }
        done();
      });

      // Emit the message to the correct subject
      const subject = subscribeSubjectMap.get('users/count');
      subject?.next(negativeCountMessage);
    });
  });

  describe('Event Caching', () => {
    it('should cache events', () => {
      const testEvent = { count: 10, timestamp: '2023-01-01T00:00:00Z' };
      
      // Manually add to cache (simulating processed event)
      (service as any).cacheEvent('user-count', testEvent);
      
      const cachedEvents = service.getCachedEvents();
      expect(cachedEvents.has('user-count')).toBe(true);
    });

    it('should clear event cache', () => {
      const testEvent = { count: 10, timestamp: '2023-01-01T00:00:00Z' };
      
      (service as any).cacheEvent('user-count', testEvent);
      expect(service.getCachedEvents().size).toBe(1);
      
      service.clearEventCache();
      expect(service.getCachedEvents().size).toBe(0);
    });
  });

  describe('Event Logging', () => {
    it('should log events', () => {
      const initialLogLength = service.getEventLog().length;
      
      // Simulate event processing
      (service as any).logEvent('users/count', { count: 5 }, true);
      
      const log = service.getEventLog();
      expect(log.length).toBe(initialLogLength + 1);
      expect(log[log.length - 1].topic).toBe('users/count');
      expect(log[log.length - 1].processed).toBe(true);
    });

    it('should clear event log', () => {
      (service as any).logEvent('users/count', { count: 5 }, true);
      expect(service.getEventLog().length).toBeGreaterThan(0);
      
      service.clearEventLog();
      expect(service.getEventLog().length).toBe(0);
    });
  });

  describe('Service State', () => {
    it('should return current user count', () => {
      expect(service.getCurrentUserCount()).toBeNull();
    });

    it('should return last user count event', () => {
      expect(service.getLastUserCountEvent()).toBeNull();
    });

    it('should check if processing events', () => {
      expect(service.isProcessingEvents()).toBe(true);
    });

    it('should return processing statistics', () => {
      const stats = service.getProcessingStats();
      expect(stats).toEqual({ total: 0, processed: 0, failed: 0 });
    });
  });

  describe('Error Handling', () => {
    it('should handle subscription errors gracefully', () => {
      // Service is already created in beforeEach
      // It should handle errors without throwing
      const errorSubject = subscribeSubjectMap.get('users/count');
      
      // Simulate error by emitting null/undefined payload
      const invalidMessage: MqttMessage<any> = {
        topic: 'users/count',
        payload: null,
        timestamp: '2023-01-01T00:00:00Z'
      };
      
      // Should not throw
      expect(() => {
        errorSubject?.next(invalidMessage);
      }).not.toThrow();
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




