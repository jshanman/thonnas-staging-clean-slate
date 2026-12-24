/**
 * Connection state enum for MQTT lifecycle
 */
export enum MqttConnectionState {
  DISCONNECTED = 'disconnected',
  CONNECTING = 'connecting',
  CONNECTED = 'connected',
  RECONNECTING = 'reconnecting',
  ERROR = 'error'
}

/**
 * Generic message interface for MQTT communication
 */
export interface MqttMessage<T = any> {
  topic: string;
  payload: T;
  timestamp: string;
}

/**
 * User count update message payload
 */
export interface UserCountPayload {
  count: number;
  timestamp: string;
}

/**
 * Publish options interface
 */
export interface PublishOptions {
  qos?: 0 | 1 | 2;
  retain?: boolean;
}



