export interface UserCountEvent {
  count: number;
  timestamp: string;
  source: 'mqtt' | 'api';
}

export interface UserCountState {
  count: number;
  lastUpdated: Date;
  isConnected: boolean;
}


