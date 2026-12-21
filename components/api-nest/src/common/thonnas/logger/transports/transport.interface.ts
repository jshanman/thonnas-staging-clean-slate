import * as winston from 'winston';
import type { ThonnasConfigService } from '../../config/thonnas-config.service';

/**
 * Winston transport plugin: implement and register via `TransportFactory` defaults or
 * `registerLoggerTransportProviders()` before app bootstrap.
 */
// @intent Pluggable transport contract for Winston behind Thonnas config
export interface TransportProvider {
  readonly name: string;

  isEnabled(configService: ThonnasConfigService): boolean;

  createTransports(
    configService: ThonnasConfigService,
  ): winston.transport | winston.transport[];
}

