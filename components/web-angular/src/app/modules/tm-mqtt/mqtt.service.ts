import { Injectable, OnDestroy } from '@angular/core';
import { Observable, Subject, BehaviorSubject, Subscription } from 'rxjs';
import { Client, Message } from 'paho-mqtt';
import { ConfigService } from '../../common/services/config.service';
import { MqttConnectionState, MqttMessage, UserCountPayload, PublishOptions } from './models/mqtt.models';

/**
 * MQTT Service for real-time communication with Mosquitto broker
 * 
 * Uses Paho MQTT for browser-first MQTT support without Node.js dependencies
 * 
 * Features:
 * - MQTT over WebSocket connection with environment-based configuration
 * - Automatic reconnection with exponential backoff
 * - Type-safe message handling
 * - Connection state management
 * - Topic-based pub/sub with generic subscribe method
 * - Last Will and Testament (LWT) for disconnect detection
 * - Structured client ID pattern: {prefix}-{identityId}-{userId}
 * - SSL/TLS support for production
 * - MQTT authentication support
 * - Metrics collection
 * - Exponential backoff retry strategy
 * 
 * Usage:
 * ```typescript
 * constructor(private mqttService: MqttService) {
 *   this.mqttService.subscribe('users/count').subscribe(message => {
 *     console.log('User count:', message.payload.count);
 *   });
 * }
 * ```
 */
@Injectable({
  providedIn: 'root'
})
export class MqttService implements OnDestroy {
  private readonly MQTT_HOST: string;
  private readonly MQTT_PORT: number;
  private readonly MQTT_USE_SSL: boolean;
  private readonly MQTT_USERNAME: string;
  private readonly MQTT_CLIENT_ID: string;
  private readonly IDENTITY_ID: string;
  private readonly USER_ID: string | null;
  private readonly CLIENT_ID_PREFIX: string;
  
  private mqttClient: Client | null = null;
  private subscriptions: Subscription[] = [];
  private reconnectTimeout: any;
  
  // Exponential backoff configuration
  private reconnectAttempts: number = 0;
  private readonly maxReconnectAttempts: number;
  private readonly baseReconnectInterval: number;
  
  // Metrics tracking
  private metrics = {
    connectionAttempts: 0,
    successfulConnections: 0,
    failedConnections: 0,
    reconnectAttempts: 0,
    messagesReceived: 0,
    messagesSent: 0,
    lastConnectedAt: null as Date | null,
    lastDisconnectedAt: null as Date | null
  };
  
  // Connection state
  private connectionStateSubject = new BehaviorSubject<MqttConnectionState>(MqttConnectionState.DISCONNECTED);
  public connectionState$: Observable<MqttConnectionState> = this.connectionStateSubject.asObservable();
  
  // Message subjects for different topics
  private messageSubjects = new Map<string, Subject<MqttMessage>>();
  private brokerSubscribedTopics = new Set<string>();

  constructor(private configService: ConfigService) {
    // Access module config via configService.config
    const mqttConfig = this.configService.config.mqtt;
    
    // @intent Respect module config host/port so public beta uses reverse-proxied domain
    this.MQTT_HOST = mqttConfig.broker;
    this.MQTT_PORT = mqttConfig.port;
    this.MQTT_USE_SSL = mqttConfig.useSSL;
    this.MQTT_USERNAME = mqttConfig.username;
    this.CLIENT_ID_PREFIX = mqttConfig.clientIdPrefix;
    this.baseReconnectInterval = mqttConfig.reconnectInterval;
    this.maxReconnectAttempts = mqttConfig.maxReconnectAttempts;
    
    // Generate identity ID (random for now, will be replaced with identity service)
    this.IDENTITY_ID = Math.random().toString(16).substr(2, 8);
    
    // Get user ID from localStorage or null for anonymous users
    // TODO: Replace with proper authentication service
    this.USER_ID = localStorage.getItem('userId') || null;
    
    // Generate client ID with pattern: {prefix}-{identityId}-{userId}
    // For anonymous users: {prefix}-{identityId}
    // For authenticated users: {prefix}-{identityId}-{userId}
    this.MQTT_CLIENT_ID = this.USER_ID 
      ? `${this.CLIENT_ID_PREFIX}-${this.IDENTITY_ID}-${this.USER_ID}`
      : `${this.CLIENT_ID_PREFIX}-${this.IDENTITY_ID}`;
    
    this.log('info', 'Service initialized', {
      broker: this.MQTT_HOST,
      port: this.MQTT_PORT,
      ssl: this.MQTT_USE_SSL,
      clientId: this.MQTT_CLIENT_ID,
      auth: !!this.MQTT_USERNAME
    });
  }

  /**
   * Structured logging helper
   */
  private log(level: 'info' | 'warn' | 'error', message: string, data?: any): void {
    if (!this.configService.isProduction()) {
      const prefix = `[MQTT]`;
      const dataStr = data ? JSON.stringify(data, null, 2) : '';
      
      switch (level) {
        case 'info':
          console.log(`${prefix} ${message}`, dataStr || '');
          break;
        case 'warn':
          console.warn(`${prefix} ${message}`, dataStr || '');
          break;
        case 'error':
          console.error(`${prefix} ${message}`, dataStr || '');
          break;
      }
    }
    
    // TODO: In production, send to structured logging service (e.g., Sentry, DataDog)
    if (this.configService.isProduction() && level === 'error') {
      // Send critical errors to monitoring service
    }
  }

  /**
   * Calculate exponential backoff delay
   */
  private getReconnectDelay(): number {
    const delay = Math.min(
      this.baseReconnectInterval * Math.pow(2, this.reconnectAttempts),
      60000 // Max 60 seconds
    );
    
    // Add jitter to prevent thundering herd
    const jitter = Math.random() * 1000;
    return delay + jitter;
  }

  /**
   * Reset reconnect attempts on successful connection
   */
  private resetReconnectAttempts(): void {
    this.reconnectAttempts = 0;
  }

  /**
   * Increment reconnect attempts and check limit
   */
  private incrementReconnectAttempts(): void {
    this.reconnectAttempts++;
    this.metrics.reconnectAttempts++;
    
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.log('error', 'Max reconnection attempts reached', {
        attempts: this.reconnectAttempts,
        maxAttempts: this.maxReconnectAttempts
      });
      this.connectionStateSubject.next(MqttConnectionState.ERROR);
      
      // Reset attempts and wait longer before retrying
      setTimeout(() => {
        this.reconnectAttempts = 0;
      }, 60000); // Wait 1 minute before allowing reconnection
    }
  }

  /**
   * Connect to MQTT broker with LWT support
   */
  public connect(): void {
    if (this.mqttClient && this.isConnected()) {
      this.log('info', 'Already connected');
      return;
    }

    this.metrics.connectionAttempts++;
    this.log('info', 'Connecting to broker', {
      broker: this.MQTT_HOST,
      port: this.MQTT_PORT,
      ssl: this.MQTT_USE_SSL,
      clientId: this.MQTT_CLIENT_ID
    });
    
    this.connectionStateSubject.next(MqttConnectionState.CONNECTING);

    // Create LWT message
    const lwtTopic = `status/user/web/${this.MQTT_CLIENT_ID}`;
    const lwtPayload = JSON.stringify({
      status: 'offline',
      clientId: this.MQTT_CLIENT_ID,
      identityId: this.IDENTITY_ID,
      userId: this.USER_ID,
      component: 'web',
      timestamp: new Date().toISOString(),
      reason: 'unexpected_disconnect'
    });

    // Create client instance
    this.mqttClient = new Client(this.MQTT_HOST, this.MQTT_PORT, this.MQTT_CLIENT_ID);

    // Set callbacks
    this.mqttClient.onConnectionLost = this.onConnectionLost.bind(this);
    this.mqttClient.onMessageArrived = this.onMessageArrived.bind(this);

    // Create will message
    const willMessage = new Message(lwtPayload);
    willMessage.destinationName = lwtTopic;
    willMessage.qos = 1;
    // Do NOT retain LWT to avoid stale online replays
    willMessage.retained = false;

    // Connect options with authentication support
    const connectOptions: any = {
      timeout: 4,
      keepAliveInterval: 60,
      cleanSession: true,
      useSSL: this.MQTT_USE_SSL,
      onSuccess: this.onConnectSuccess.bind(this),
      onFailure: this.onConnectFailure.bind(this),
      willMessage: willMessage
    };

    // @intent No password: the connection is anonymous (see queue-mqtt's bootstrap-emqx.sh),
    // scoped only by this self-declared username matching a fixed ACL entry. A credential baked
    // into browser JS would be world-readable and protect nothing -- see TODO.md for the planned
    // short-lived-token auth replacement.
    if (this.MQTT_USERNAME) {
      connectOptions.userName = this.MQTT_USERNAME;
      this.log('info', 'Using scoped MQTT identity (anonymous connection, ACL-restricted)');
    }

    try {
      this.mqttClient.connect(connectOptions);
    } catch (error) {
      this.log('error', 'Failed to create client', { error });
      this.connectionStateSubject.next(MqttConnectionState.ERROR);
      this.incrementReconnectAttempts();
      this.scheduleReconnect();
    }
  }

  /**
   * Connection success callback
   */
  private onConnectSuccess(): void {
    this.metrics.successfulConnections++;
    this.metrics.lastConnectedAt = new Date();
    this.log('info', 'Connected successfully', {
      clientId: this.MQTT_CLIENT_ID,
      broker: this.MQTT_HOST
    });
    
    this.connectionStateSubject.next(MqttConnectionState.CONNECTED);
    this.resetReconnectAttempts();

    // @intent Restore topic subscriptions whenever a broker connection opens.
    this.brokerSubscribedTopics.clear();
    this.subscribeToRegisteredTopics();

    // Publish online status
    this.publishClientStatus('online');
  }

  /**
   * Connection failure callback
   */
  private onConnectFailure(error: any): void {
    this.metrics.failedConnections++;
    this.metrics.lastDisconnectedAt = new Date();
    this.log('error', 'Connection failed', {
      error: error.errorMessage || error,
      attempts: this.reconnectAttempts
    });
    
    this.connectionStateSubject.next(MqttConnectionState.ERROR);
    this.incrementReconnectAttempts();
    this.scheduleReconnect();
  }

  /**
   * Schedule reconnection with exponential backoff
   */
  private scheduleReconnect(): void {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.log('error', 'Max reconnection attempts reached, waiting before retry');
      return;
    }

    const delay = this.getReconnectDelay();
    this.log('info', 'Scheduling reconnection', {
      delay: `${delay}ms`,
      attempts: this.reconnectAttempts
    });

    this.reconnectTimeout = setTimeout(() => {
      this.connectionStateSubject.next(MqttConnectionState.RECONNECTING);
      this.connect();
    }, delay);
  }

  /**
   * Connection lost callback
   */
  private onConnectionLost(responseObject: any): void {
    this.metrics.lastDisconnectedAt = new Date();
    this.log('warn', 'Connection lost', { 
      error: responseObject.errorMessage 
    });

    this.brokerSubscribedTopics.clear();
    this.connectionStateSubject.next(MqttConnectionState.DISCONNECTED);
    this.incrementReconnectAttempts();
    this.scheduleReconnect();
  }

  /**
   * Message arrived callback
   */
  private onMessageArrived(message: Message): void {
    this.metrics.messagesReceived++;
    this.handleMessage(message.destinationName, message.payloadString);
  }

  /**
   * Handle incoming MQTT messages
   */
  private handleMessage(topic: string, messageString: string): void {
    try {
      const payload = JSON.parse(messageString);
      const mqttMessage: MqttMessage = {
        topic: topic,
        payload: payload,
        timestamp: new Date().toISOString()
      };

      // Emit to topic-specific subject
      const subject = this.messageSubjects.get(topic);
      if (subject) {
        subject.next(mqttMessage);
      }

      // Also emit to wildcard subjects
      for (const [pattern, subject] of this.messageSubjects.entries()) {
        if (pattern !== topic && this.topicMatches(pattern, topic)) {
          subject.next(mqttMessage);
        }
      }

    } catch (error) {
      this.log('error', 'Error parsing message', { error, topic });
    }
  }

  /**
   * Disconnect from MQTT broker
   */
  public disconnect(): void {
    this.log('info', 'Disconnecting');
    
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }
    
    if (this.mqttClient && this.isConnected()) {
      // Publish offline status before disconnecting
      this.publishClientStatus('offline');
      
      this.mqttClient.disconnect();
    }
    
    this.mqttClient = null;
    this.brokerSubscribedTopics.clear();
    this.connectionStateSubject.next(MqttConnectionState.DISCONNECTED);
  }

  /**
   * Subscribe to a specific MQTT topic
   * Generic method that can be used for any topic subscription
   * Returns an observable that emits messages for that topic
   */
  public subscribe<T = any>(topic: string): Observable<MqttMessage<T>> {
    const subject = this.ensureMessageSubject(topic);

    if (!this.mqttClient || !this.isConnected()) {
      this.log('warn', 'Registered topic; will subscribe after connection', { topic });
      return subject.asObservable() as Observable<MqttMessage<T>>;
    }

    this.subscribeToBroker(topic);

    return subject.asObservable() as Observable<MqttMessage<T>>;
  }

  // @intent Ensure callers keep a live stream even before MQTT connects.
  private ensureMessageSubject(topic: string): Subject<MqttMessage> {
    if (!this.messageSubjects.has(topic)) {
      this.messageSubjects.set(topic, new Subject<MqttMessage>());
    }

    return this.messageSubjects.get(topic)!;
  }

  // @intent Replay registered subscriptions after connect and reconnect.
  private subscribeToRegisteredTopics(): void {
    for (const topic of this.messageSubjects.keys()) {
      this.subscribeToBroker(topic);
    }
  }

  // @intent Subscribe the active broker client once per registered topic.
  private subscribeToBroker(topic: string): void {
    if (!this.mqttClient || !this.isConnected()) {
      this.log('warn', 'Cannot subscribe yet: not connected', { topic });
      return;
    }

    if (this.brokerSubscribedTopics.has(topic)) {
      this.log('info', 'Already subscribed to topic', { topic });
      return;
    }

    this.log('info', 'Subscribing to topic', { topic });

    this.brokerSubscribedTopics.add(topic);
    this.mqttClient.subscribe(topic, {
      qos: 1,
      onSuccess: () => {
        this.log('info', 'Successfully subscribed', { topic });
      },
      onFailure: (error: any) => {
        this.brokerSubscribedTopics.delete(topic);
        this.log('error', 'Subscription error', { topic, error });
      }
    });
  }

  /**
   * Publish a message to a specific topic
   */
  public publish<T = any>(topic: string, payload: T, options?: PublishOptions): void {
    if (!this.mqttClient || !this.isConnected()) {
      this.log('error', 'Cannot publish: not connected', { topic });
      return;
    }

    try {
      const message = JSON.stringify(payload);
      const messageObj = new Message(message);
      messageObj.destinationName = topic;
      messageObj.qos = options?.qos || 0;
      messageObj.retained = options?.retain || false;
      
      this.mqttClient.send(messageObj);
      this.metrics.messagesSent++;
      this.log('info', 'Published message', { topic, qos: messageObj.qos });
    } catch (error) {
      this.log('error', 'Error publishing message', { topic, error });
    }
  }

  /**
   * Get current connection state
   */
  public getConnectionState(): MqttConnectionState {
    return this.connectionStateSubject.value;
  }

  /**
   * Check if client is connected
   */
  public isConnected(): boolean {
    return this.mqttClient ? this.mqttClient.isConnected() : false;
  }

  /**
   * Get MQTT metrics
   */
  public getMetrics() {
    return {
      ...this.metrics,
      currentReconnectAttempts: this.reconnectAttempts,
      maxReconnectAttempts: this.maxReconnectAttempts,
      uptime: this.metrics.lastConnectedAt 
        ? Date.now() - this.metrics.lastConnectedAt.getTime()
        : 0
    };
  }

  /**
   * Type guard for user count messages
   */
  public isUserCountMessage(message: MqttMessage): message is MqttMessage<UserCountPayload> {
    return message.topic === 'users/count' && 
           message.payload?.hasOwnProperty('count');
  }

  /**
   * Check if topic matches pattern (supports wildcards)
   */
  private topicMatches(pattern: string, topic: string): boolean {
    // Simple wildcard matching
    // users/# matches users/count, users/status, etc.
    // users/+ matches users/count but not users/count/details
    
    const patternParts = pattern.split('/');
    const topicParts = topic.split('/');

    for (let i = 0; i < patternParts.length; i++) {
      if (patternParts[i] === '#') {
        return true; // Multi-level wildcard
      }
      if (patternParts[i] === '+') {
        continue; // Single-level wildcard
      }
      if (patternParts[i] !== topicParts[i]) {
        return false;
      }
    }

    return patternParts.length === topicParts.length;
  }

  /**
   * Publish client status for LWT-like functionality
   * @param status - 'online' or 'offline'
   */
  private publishClientStatus(status: 'online' | 'offline'): void {
    if (!this.mqttClient || !this.isConnected()) {
      return;
    }

    const statusTopic = `status/user/web/${this.MQTT_CLIENT_ID}`;
    const statusPayload = {
      status: status,
      clientId: this.MQTT_CLIENT_ID,
      identityId: this.IDENTITY_ID,
      userId: this.USER_ID,
      component: 'web',
      timestamp: new Date().toISOString(),
      reason: status === 'online' ? 'graceful_connect' : 'graceful_disconnect'
    };

    try {
      // Publish with retain=false to avoid registry inflation
      this.publish(statusTopic, statusPayload, { 
        qos: 1, 
        retain: false 
      });
      this.log('info', `Published ${status} status`, { topic: statusTopic });
    } catch (error) {
      this.log('error', 'Error publishing client status', { error });
    }
  }

  /**
   * Get client information for debugging
   */
  public getClientInfo(): { clientId: string; identityId: string; userId: string | null; component: string } {
    return {
      clientId: this.MQTT_CLIENT_ID,
      identityId: this.IDENTITY_ID,
      userId: this.USER_ID,
      component: 'web'
    };
  }

  /**
   * Cleanup on service destruction
   */
  ngOnDestroy(): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }
    this.subscriptions.forEach(sub => sub.unsubscribe());
    this.disconnect();
    this.connectionStateSubject.complete();
    
    // Complete all message subjects
    this.messageSubjects.forEach(subject => subject.complete());
    this.messageSubjects.clear();
  }
}



