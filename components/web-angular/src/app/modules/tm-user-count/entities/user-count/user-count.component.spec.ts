import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Subject, BehaviorSubject, of } from 'rxjs';
import { UserCountComponent } from '../../widgets/user-count-widget/user-count.component';
import { UserCountService } from './api/user-count.service';
import { MqttConnectionState } from '../../testing/mqtt.testing';

describe('UserCountComponent', () => {
  let component: UserCountComponent;
  let fixture: ComponentFixture<UserCountComponent>;
  let userCountServiceMock: jasmine.SpyObj<UserCountService>;
  let userCountSubject: BehaviorSubject<number>;
  let connectionStateSubject: BehaviorSubject<MqttConnectionState>;
  let loadingSubject: BehaviorSubject<boolean>;

  beforeEach(async () => {
    // Create mock subjects
    userCountSubject = new BehaviorSubject<number>(0);
    connectionStateSubject = new BehaviorSubject<MqttConnectionState>(MqttConnectionState.DISCONNECTED);
    loadingSubject = new BehaviorSubject<boolean>(true);

    // Create mock UserCountService
    userCountServiceMock = jasmine.createSpyObj('UserCountService', [
      'getCurrentUserCount',
      'getConnectionState',
      'getCurrentError',
      'isLoading',
      'retryConnection',
      'getServiceStatus',
      'getProcessingStats',
      'getCachedEvents',
      'clearCachedEvents',
      'getEventLog',
      'clearEventLog',
      'isHealthy',
      'refreshUserCount'
    ]);
    
    // Setup mock observables
    Object.defineProperty(userCountServiceMock, 'userCount$', {
      get: () => userCountSubject.asObservable()
    });
    Object.defineProperty(userCountServiceMock, 'connectionState$', {
      get: () => connectionStateSubject.asObservable()
    });
    Object.defineProperty(userCountServiceMock, 'loading$', {
      get: () => loadingSubject.asObservable()
    });

    await TestBed.configureTestingModule({
      imports: [UserCountComponent],
      providers: [
        { provide: UserCountService, useValue: userCountServiceMock }
      ]
    }).compileComponents();
    
    fixture = TestBed.createComponent(UserCountComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    userCountSubject.complete();
    connectionStateSubject.complete();
    loadingSubject.complete();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('Initial State', () => {
    it('should start with user count of 0', () => {
      expect(component.userCount).toBe(0);
    });

    it('should start in loading state', () => {
      expect(component.isLoading).toBe(true);
    });

    it('should start in DISCONNECTED connection state', () => {
      expect(component.connectionState).toBe(MqttConnectionState.DISCONNECTED);
    });
  });

  describe('Connection State Updates', () => {
    beforeEach(() => {
      fixture.detectChanges(); // Initialize component and subscriptions
    });

    it('should update connection state when state changes', () => {
      connectionStateSubject.next(MqttConnectionState.CONNECTING);
      expect(component.connectionState).toBe(MqttConnectionState.CONNECTING);

      connectionStateSubject.next(MqttConnectionState.CONNECTED);
      expect(component.connectionState).toBe(MqttConnectionState.CONNECTED);
    });

    it('should stop loading when connected', () => {
      component.isLoading = true;
      connectionStateSubject.next(MqttConnectionState.CONNECTED);
      expect(component.isLoading).toBe(false);
    });

    it('should handle reconnecting state', () => {
      connectionStateSubject.next(MqttConnectionState.CONNECTED);
      component.isLoading = false;

      connectionStateSubject.next(MqttConnectionState.RECONNECTING);
      expect(component.isLoading).toBe(false); // Should show reconnecting, not loading
      expect(component.connectionState).toBe(MqttConnectionState.RECONNECTING);
    });
  });

  describe('User Count Updates', () => {
    beforeEach(() => {
      fixture.detectChanges();
    });

    it('should update user count when count changes', () => {
      userCountSubject.next(5);
      expect(component.userCount).toBe(5);

      userCountSubject.next(10);
      expect(component.userCount).toBe(10);
    });

    it('should handle multiple rapid updates', () => {
      userCountSubject.next(1);
      userCountSubject.next(2);
      userCountSubject.next(3);
      expect(component.userCount).toBe(3);
    });
  });

  describe('Loading State', () => {
    beforeEach(() => {
      fixture.detectChanges();
    });

    it('should update loading state', () => {
      loadingSubject.next(false);
      expect(component.isLoading).toBe(false);

      loadingSubject.next(true);
      expect(component.isLoading).toBe(true);
    });
  });

  describe('Status Class Methods', () => {
    it('should return correct status class for CONNECTED', () => {
      component.connectionState = MqttConnectionState.CONNECTED;
      expect(component.getStatusClass()).toBe('status-connected');
    });

    it('should return correct status class for CONNECTING', () => {
      component.connectionState = MqttConnectionState.CONNECTING;
      expect(component.getStatusClass()).toBe('status-reconnecting');
    });

    it('should return correct status class for RECONNECTING', () => {
      component.connectionState = MqttConnectionState.RECONNECTING;
      expect(component.getStatusClass()).toBe('status-reconnecting');
    });

    it('should return correct status class for DISCONNECTED', () => {
      component.connectionState = MqttConnectionState.DISCONNECTED;
      expect(component.getStatusClass()).toBe('status-disconnected');
    });

    it('should return correct status class for ERROR', () => {
      component.connectionState = MqttConnectionState.ERROR;
      expect(component.getStatusClass()).toBe('status-disconnected');
    });
  });

  describe('Tooltip Text', () => {
    it('should return connecting message when loading', () => {
      component.isLoading = true;
      component.connectionState = MqttConnectionState.CONNECTING;
      expect(component.getTooltipText()).toBe('Connecting...');
    });

    it('should return user count for CONNECTED state', () => {
      component.isLoading = false;
      component.connectionState = MqttConnectionState.CONNECTED;
      component.userCount = 5;
      expect(component.getTooltipText()).toBe('5 users currently online');
    });

    it('should handle singular user count', () => {
      component.isLoading = false;
      component.connectionState = MqttConnectionState.CONNECTED;
      component.userCount = 1;
      expect(component.getTooltipText()).toBe('1 user currently online');
    });

    it('should default to 1 when count is 0', () => {
      component.isLoading = false;
      component.connectionState = MqttConnectionState.CONNECTED;
      component.userCount = 0;
      expect(component.getTooltipText()).toBe('1 user currently online');
    });

    it('should return reconnecting message', () => {
      component.isLoading = false;
      component.connectionState = MqttConnectionState.RECONNECTING;
      expect(component.getTooltipText()).toBe('Reconnecting...');
    });

    it('should return disconnected message', () => {
      component.isLoading = false;
      component.connectionState = MqttConnectionState.DISCONNECTED;
      expect(component.getTooltipText()).toBe('Disconnected');
    });

    it('should return error message', () => {
      component.isLoading = false;
      component.connectionState = MqttConnectionState.ERROR;
      expect(component.getTooltipText()).toBe('Connection error');
    });
  });

  describe('Display Text Methods', () => {
    it('should format user count text correctly', () => {
      component.userCount = 5;
      expect(component.getUserCountText()).toBe('5 users online');
    });

    it('should handle singular user count text', () => {
      component.userCount = 1;
      expect(component.getUserCountText()).toBe('1 user online');
    });

    it('should default to 1 when count is 0', () => {
      component.userCount = 0;
      expect(component.getUserCountText()).toBe('1 user online');
    });

    it('should return compact text for mobile', () => {
      component.userCount = 5;
      expect(component.getCompactText()).toBe('5');
    });

    it('should return medium text for tablet', () => {
      component.userCount = 5;
      expect(component.getMediumText()).toBe('5 online');
    });
  });

  describe('Cleanup', () => {
    it('should clean up subscriptions on destroy', () => {
      fixture.detectChanges();
      const unsubscribeSpy = spyOn(component['subscriptions'][0], 'unsubscribe');
      
      component.ngOnDestroy();
      
      expect(unsubscribeSpy).toHaveBeenCalled();
    });
  });
});




