import * as winston from 'winston';

/**
 * Base interface for all Winston transport implementations
 * 
 * Each transport implementation should:
 * 1. Check if it's enabled via configuration
 * 2. Validate required configuration
 * 3. Return Winston transport instance(s)
 */
export interface TransportProvider {
  /**
   * Transport identifier (e.g., 'console', 'file', 'cloudwatch')
   */
  readonly name: string;

  /**
   * Check if transport is enabled via configuration
   */
  isEnabled(configService: any): boolean;

  /**
   * Create and return Winston transport instance(s)
   * May return single transport or array of transports
   */
  createTransports(configService: any): winston.transport | winston.transport[];
}
