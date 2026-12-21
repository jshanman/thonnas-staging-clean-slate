import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { UserCountService } from '../../entities/user-count/api/user-count.service';
import { MqttConnectionState } from '../../../tm-mqtt';

/**
 * UserCountComponent displays the number of users currently online
 * and the MQTT connection status.
 * 
 * Features:
 * - Real-time user count updates via MQTT
 * - Connection status indicator (colored dot)
 * - Responsive design (mobile/tablet/desktop)
 * - Loading state while connecting
 * - Tooltip with additional information
 * 
 * Usage:
 * ```html
 * <app-user-count></app-user-count>
 * ```
 */
@Component({
  selector: 'app-user-count',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './user-count.component.html',
  styleUrl: './user-count.component.scss'
})
export class UserCountComponent implements OnInit, OnDestroy {
  /** Current number of users online */
  userCount: number = 0;
  
  /** Current MQTT connection state */
  connectionState: MqttConnectionState = MqttConnectionState.DISCONNECTED;
  
  /** Loading state while initial connection */
  isLoading: boolean = true;
  
  /** Expose MqttConnectionState enum to template */
  ConnectionState = MqttConnectionState;
  
  private subscriptions: Subscription[] = [];

  constructor(private userCountService: UserCountService) {}

  ngOnInit(): void {
    // Subscribe to user count updates
    this.subscriptions.push(
      this.userCountService.userCount$.subscribe(count => {
        this.userCount = count;
      })
    );

    // Subscribe to connection state changes
    this.subscriptions.push(
      this.userCountService.connectionState$.subscribe(state => {
        this.connectionState = state;
        
        // Stop loading when connected
        if (state === MqttConnectionState.CONNECTED) {
          this.isLoading = false;
        }
        
        // Set loading when reconnecting
        if (state === MqttConnectionState.RECONNECTING) {
          this.isLoading = false; // Show reconnecting state, not loading skeleton
        }
      })
    );

    // Subscribe to loading state
    this.subscriptions.push(
      this.userCountService.loading$.subscribe(loading => {
        this.isLoading = loading;
      })
    );
  }

  ngOnDestroy(): void {
    // Clean up subscriptions to prevent memory leaks
    this.subscriptions.forEach(sub => sub.unsubscribe());
  }

  /**
   * Get the CSS class for the connection status indicator
   */
  getStatusClass(): string {
    switch (this.connectionState) {
      case MqttConnectionState.CONNECTED:
        return 'status-connected';
      case MqttConnectionState.CONNECTING:
      case MqttConnectionState.RECONNECTING:
        return 'status-reconnecting';
      case MqttConnectionState.DISCONNECTED:
      case MqttConnectionState.ERROR:
        return 'status-disconnected';
      default:
        return 'status-disconnected';
    }
  }

  /**
   * Get the tooltip text based on connection state
   */
  getTooltipText(): string {
    if (this.isLoading || this.connectionState === MqttConnectionState.CONNECTING) {
      return 'Connecting...';
    }
    
    switch (this.connectionState) {
      case MqttConnectionState.CONNECTED:
        const displayCount = this.userCount === 0 ? 1 : this.userCount;
        return `${displayCount} ${displayCount === 1 ? 'user' : 'users'} currently online`;
      case MqttConnectionState.RECONNECTING:
        return 'Reconnecting...';
      case MqttConnectionState.DISCONNECTED:
        return 'Disconnected';
      case MqttConnectionState.ERROR:
        return 'Connection error';
      default:
        return 'Unknown state';
    }
  }

  /**
   * Get the display text for user count
   * Defaults to 1 when count is 0 (since someone is viewing the page)
   */
  getUserCountText(): string {
    const displayCount = this.userCount === 0 ? 1 : this.userCount;
    if (displayCount === 1) {
      return '1 user online';
    }
    return `${displayCount} users online`;
  }

  /**
   * Get the compact display text (for mobile)
   */
  getCompactText(): string {
    const displayCount = this.userCount === 0 ? 1 : this.userCount;
    return `${displayCount}`;
  }

  /**
   * Get the medium display text (for tablet)
   */
  getMediumText(): string {
    const displayCount = this.userCount === 0 ? 1 : this.userCount;
    return `${displayCount} online`;
  }
}



