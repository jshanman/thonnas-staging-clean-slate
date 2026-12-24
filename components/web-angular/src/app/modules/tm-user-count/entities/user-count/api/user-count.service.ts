import { Injectable, OnDestroy } from '@angular/core';
import { Observable, BehaviorSubject, Subscription } from 'rxjs';
import { MqttService, MqttConnectionState, MqttEventService, UserCountPayload } from '../../../../tm-mqtt';

/**
 * User Count Service for unified user count management
 * 
 * Features:
 * - Unified user count stream from MQTT events
 * - Fallback mechanisms for MQTT failures
 * - Error handling and recovery
 * - Connection state integration
 * 
 * Usage:
 * ```typescript
 * constructor(private userCountService: UserCountService) {
 *   this.userCountService.userCount$.subscribe(count => {
 *     console.log('Current user count:', count);
 *   });
 * }
 * ```
 */
@Injectable({
  providedIn: 'root'
})
export class UserCountService implements OnDestroy {
  private subscriptions: Subscription[] = [];
  
  // User count state
  private userCountSubject = new BehaviorSubject<number>(0);
  public userCount$: Observable<number> = this.userCountSubject.asObservable();
  
  // Connection state
  private connectionStateSubject = new BehaviorSubject<MqttConnectionState>(MqttConnectionState.DISCONNECTED);
  public connectionState$: Observable<MqttConnectionState> = this.connectionStateSubject.asObservable();
  
  // Error state
  private errorSubject = new BehaviorSubject<string | null>(null);
  public error$: Observable<string | null> = this.errorSubject.asObservable();
  
  // Loading state
  private loadingSubject = new BehaviorSubject<boolean>(true);
  public loading$: Observable<boolean> = this.loadingSubject.asObservable();

  constructor(
    private mqttService: MqttService,
    private mqttEventService: MqttEventService
  ) {
    this.initializeService();
  }

  /**
   * Initialize the service
   */
  private initializeService(): void {
    // Subscribe to MQTT connection state
    this.subscriptions.push(
      this.mqttService.connectionState$.subscribe(state => {
        this.connectionStateSubject.next(state);
        this.updateLoadingState(state);
      })
    );

    // Subscribe to user count events
    this.subscriptions.push(
      this.mqttEventService.userCountEvents$.subscribe(
        (event: UserCountPayload | null) => {
          if (event) {
            this.updateUserCount(event.count);
            this.clearError();
          }
        },
        (error) => {
          this.handleError('Failed to process user count event', error);
        }
      )
    );

    // Initialize MQTT connection
    this.connect();
  }

  /**
   * Connect to MQTT service
   */
  private connect(): void {
    try {
      this.mqttService.connect();
    } catch (error) {
      this.handleError('Failed to connect to MQTT service', error);
    }
  }

  /**
   * Update user count
   * @usecase LivePresenceDisplay@1.0.0 [e7b4c5d6-9f80-4b1c-a245-6d7e8f9a0b1c]
   * @action updateUserCount
   */
  private updateUserCount(count: number): void {
    if (typeof count === 'number' && count >= 0) {
      this.userCountSubject.next(count);
      console.log('✅ UI User Count Updated:', {
        count: count,
        timestamp: new Date().toISOString(),
        previousCount: this.userCountSubject.value
      });
    } else {
      console.warn('[User Count Service] Invalid user count:', count);
    }
  }

  /**
   * Update loading state based on connection state
   */
  private updateLoadingState(state: MqttConnectionState): void {
    const isLoading = state === MqttConnectionState.CONNECTING || 
                     state === MqttConnectionState.DISCONNECTED;
    this.loadingSubject.next(isLoading);
  }

  /**
   * Handle errors
   */
  private handleError(message: string, error: any): void {
    const errorMessage = `${message}: ${error?.message || error}`;
    console.error('[User Count Service]', errorMessage);
    this.errorSubject.next(errorMessage);
  }

  /**
   * Clear error state
   */
  private clearError(): void {
    this.errorSubject.next(null);
  }

  /**
   * Get current user count
   */
  public getCurrentUserCount(): number {
    return this.userCountSubject.value;
  }

  /**
   * Get current connection state
   */
  public getConnectionState(): MqttConnectionState {
    return this.connectionStateSubject.value;
  }

  /**
   * Get current error state
   */
  public getCurrentError(): string | null {
    return this.errorSubject.value;
  }

  /**
   * Get current loading state
   */
  public isLoading(): boolean {
    return this.loadingSubject.value;
  }

  /**
   * Retry connection
   */
  public retryConnection(): void {
    this.clearError();
    this.loadingSubject.next(true);
    this.connect();
  }

  /**
   * Get service status
   */
  public getServiceStatus(): {
    userCount: number;
    connectionState: MqttConnectionState;
    error: string | null;
    loading: boolean;
    isProcessingEvents: boolean;
  } {
    return {
      userCount: this.getCurrentUserCount(),
      connectionState: this.getConnectionState(),
      error: this.getCurrentError(),
      loading: this.isLoading(),
      isProcessingEvents: this.mqttEventService.isProcessingEvents()
    };
  }

  /**
   * Get processing statistics
   */
  public getProcessingStats(): { total: number; processed: number; failed: number } {
    return this.mqttEventService.getProcessingStats();
  }

  /**
   * Get cached events
   */
  public getCachedEvents(): Map<string, any> {
    return this.mqttEventService.getCachedEvents();
  }

  /**
   * Clear cached events
   */
  public clearCachedEvents(): void {
    this.mqttEventService.clearEventCache();
  }

  /**
   * Get event log
   */
  public getEventLog(): Array<{ timestamp: string; topic: string; payload: any; processed: boolean; error?: string }> {
    return this.mqttEventService.getEventLog();
  }

  /**
   * Clear event log
   */
  public clearEventLog(): void {
    this.mqttEventService.clearEventLog();
  }

  /**
   * Check if service is healthy
   */
  public isHealthy(): boolean {
    const state = this.getConnectionState();
    const hasError = this.getCurrentError() !== null;
    
    return (state === MqttConnectionState.CONNECTED || state === MqttConnectionState.RECONNECTING) && !hasError;
  }

  /**
   * Force refresh user count
   */
  public refreshUserCount(): void {
    // This would typically trigger a request to get current count
    // For now, we rely on MQTT events for real-time updates
    console.log('[User Count Service] Refresh requested - waiting for MQTT event');
  }

  /**
   * Cleanup on service destruction
   */
  ngOnDestroy(): void {
    this.subscriptions.forEach(sub => sub.unsubscribe());
    this.userCountSubject.complete();
    this.connectionStateSubject.complete();
    this.errorSubject.complete();
    this.loadingSubject.complete();
  }
}



