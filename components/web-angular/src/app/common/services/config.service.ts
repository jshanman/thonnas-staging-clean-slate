import { Injectable } from '@angular/core';
import { environment } from '../../../environments/environment';
import { Environment } from '../../../environments/environment.model';

/**
 * Configuration Service
 * 
 * Simple injectable wrapper around the environment configuration.
 * Exposes environment as a public property for easy access and mocking.
 * 
 * Usage:
 * ```typescript
 * constructor(private configService: ConfigService) {
 *   const apiUrl = this.configService.config.apiBaseUrl;
 *   const mqttBroker = this.configService.config.mqtt.broker;
 *   const isDebug = this.configService.config.enableDebugTools;
 * }
 * ```
 * 
 * For mocking in tests:
 * ```typescript
 * const mockConfig = {
 *   config: { apiBaseUrl: 'http://test', mqtt: {...}, ... }
 * } as ConfigService;
 * ```
 */
@Injectable({
  providedIn: 'root'
})
export class ConfigService {
  /**
   * Complete environment configuration
   * 
   * Includes:
   * - Core app config (apiBaseUrl, version, feature flags, logging)
   * - Module-specific configs (mqtt, growthbook, etc.)
   * 
   * Access directly: `this.configService.config.mqtt.broker`
   */
  public readonly config: Environment;

  constructor() {
    this.config = environment;
    this.logConfiguration();
  }

  /**
   * Check if running in production environment
   */
  public isProduction(): boolean {
    return this.config.production;
  }

  /**
   * Log current configuration on startup (non-production only)
   */
  private logConfiguration(): void {
    if (!this.config.production) {
      console.log('=== App Configuration ===');
      console.log('Environment:', this.config.name);
      console.log('Type:', this.config.type);
      console.log('Version:', this.config.version);
      console.log(
        'Users API:',
        (this.config as { user?: { apiBaseUrl?: string } }).user?.apiBaseUrl || 'N/A'
      );
      console.log('Debug Tools:', this.config.enableDebugTools);
      console.log('Analytics:', this.config.enableAnalytics);
      console.log('Error Reporting:', this.config.enableErrorReporting);
      console.log('Log Level:', this.config.logLevel);
      console.log('Module Configs Loaded:', Object.keys(this.config).filter(k => 
        typeof this.config[k as keyof Environment] === 'object' && 
        !['type', 'name', 'production'].includes(k)
      ).join(', '));
      console.log('========================');
    }
  }
}


