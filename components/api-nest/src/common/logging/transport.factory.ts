import * as winston from 'winston';
import { TransportProvider } from './transports/transport.interface';
import { ConsoleTransportProvider } from './transports/console.transport';
import { FileTransportProvider } from './transports/file.transport';

/**
 * Transport Factory
 * 
 * Manages registration and creation of Winston transports
 * based on configuration.
 * 
 * To add a new transport:
 * 1. Create a new transport provider implementing TransportProvider
 * 2. Register it in the DEFAULT_PROVIDERS array
 * 3. Add configuration in default.json under logging.transports.{name}
 * 
 * Example configuration:
 * ```json
 * {
 *   "logging": {
 *     "transports": {
 *       "console": { "enabled": true },
 *       "file": { "enabled": true },
 *       "cloudwatch": { "enabled": false }
 *     }
 *   }
 * }
 * 
 */
export class TransportFactory {
  /**
   * Default transport providers
   * Add new transport providers here to make them available
   */
  private static readonly DEFAULT_PROVIDERS: TransportProvider[] = [
    new ConsoleTransportProvider(),
    new FileTransportProvider()
  ];

  private readonly providers: Map<string, TransportProvider> = new Map();

  constructor(providers: TransportProvider[] = TransportFactory.DEFAULT_PROVIDERS) {
    providers.forEach((provider) => {
      this.registerProvider(provider);
    });
  }

  /**
   * Register a custom transport provider
   */
  registerProvider(provider: TransportProvider): void {
    if (this.providers.has(provider.name)) {
      throw new Error(`Transport provider '${provider.name}' is already registered`);
    }
    this.providers.set(provider.name, provider);
  }

  /**
   * Create all enabled transports based on configuration
   */
  createTransports(configService: any): winston.transport[] {
    const transports: winston.transport[] = [];

    for (const [name, provider] of this.providers.entries()) {
      try {
        if (provider.isEnabled(configService)) {
          const providerTransports = provider.createTransports(configService);
          
          // Handle single transport or array of transports
          if (Array.isArray(providerTransports)) {
            transports.push(...providerTransports);
          } else {
            transports.push(providerTransports);
          }

          console.log(`✓ Logger transport '${name}' enabled`);
        } else {
          console.log(`○ Logger transport '${name}' disabled`);
        }
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error(`✗ Failed to create transport '${name}':`, errorMessage);
        // Continue with other transports even if one fails
      }
    }

    if (transports.length === 0) {
      console.warn('⚠ No logging transports enabled! Falling back to console.');
      // Fallback to console if no transports were created
      transports.push(new ConsoleTransportProvider().createTransports(configService) as winston.transport);
    }

    return transports;
  }

  /**
   * Get list of registered transport names
   */
  getRegisteredTransports(): string[] {
    return Array.from(this.providers.keys());
  }

  /**
   * Check if a transport is registered
   */
  hasProvider(name: string): boolean {
    return this.providers.has(name);
  }
}
