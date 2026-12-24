import * as winston from 'winston';
import type { ThonnasConfigService } from '../config/thonnas-config.service';
import { TransportProvider } from './transports/transport.interface';
import { ConsoleTransportProvider } from './transports/console.transport';
import { FileTransportProvider } from './transports/file.transport';

/** Extra providers registered before bootstrap (e.g. from `main.ts`). */
let additionalTransportProviders: TransportProvider[] = [];

/**
 * Register additional Winston `TransportProvider`s **before** `NestFactory.create()` so `WinstonModule` picks them up.
 */
// @intent Allow components/modules to contribute transports without editing DEFAULT_PROVIDERS
export function registerLoggerTransportProviders(providers: TransportProvider[]): void {
  additionalTransportProviders.push(...providers);
}

/** @internal Tests only */
export function resetLoggerTransportProviderRegistry(): void {
  additionalTransportProviders = [];
}

/**
 * Creates Winston transports from built-in defaults plus any registered extras.
 *
 * Built-ins: **console** (default on), **file**. Override via `logging.transports.*` in config.
 */
export class TransportFactory {
  private static readonly DEFAULT_PROVIDERS: TransportProvider[] = [
    new ConsoleTransportProvider(),
    new FileTransportProvider(),
  ];

  private readonly providers: Map<string, TransportProvider> = new Map();

  constructor(
    providers: TransportProvider[] = [
      ...TransportFactory.DEFAULT_PROVIDERS,
      ...additionalTransportProviders,
    ],
  ) {
    providers.forEach((provider) => {
      this.registerProvider(provider);
    });
  }

  registerProvider(provider: TransportProvider): void {
    if (this.providers.has(provider.name)) {
      throw new Error(`Transport provider '${provider.name}' is already registered`);
    }
    this.providers.set(provider.name, provider);
  }

  createTransports(configService: ThonnasConfigService): winston.transport[] {
    const transports: winston.transport[] = [];

    for (const [name, provider] of this.providers.entries()) {
      try {
        if (provider.isEnabled(configService)) {
          const providerTransports = provider.createTransports(configService);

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
      }
    }

    if (transports.length === 0) {
      console.warn('⚠ No logging transports enabled! Falling back to console.');
      transports.push(
        new ConsoleTransportProvider().createTransports(configService) as winston.transport,
      );
    }

    return transports;
  }

  getRegisteredTransports(): string[] {
    return Array.from(this.providers.keys());
  }

  hasProvider(name: string): boolean {
    return this.providers.has(name);
  }
}

