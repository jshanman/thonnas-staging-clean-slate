import { WinstonModuleOptions } from 'nest-winston';
import * as winston from 'winston';
import { TransportFactory } from './transport.factory';
import { ThonnasConfigService } from '../config/thonnas-config.service';

/**
 * Winston configuration for **structured application logging** (separate from `ThonnasLogger` contract sink).
 *
 * Uses pluggable `TransportProvider`s; **console is enabled by default** (`logging.transports.console.enabled`).
 * Register extra providers at startup via `registerLoggerTransportProviders()` before `NestFactory.create()`.
 */
// @intent Build Winston options from ThonnasConfigService and registered transport providers
export function createWinstonConfig(configService: ThonnasConfigService): WinstonModuleOptions {
  const transportFactory = new TransportFactory();
  const transports = transportFactory.createTransports(configService);

  const logDirectory = configService.get<string>(
    'logging.transports.file.directory',
    'logs',
  );

  return {
    transports,
    exceptionHandlers: [
      new winston.transports.File({
        filename: `${logDirectory}/exceptions.log`,
      }),
    ],
    rejectionHandlers: [
      new winston.transports.File({
        filename: `${logDirectory}/rejections.log`,
      }),
    ],
  };
}

export const winstonModuleConfig = {
  useFactory: (configService: ThonnasConfigService): WinstonModuleOptions => {
    return createWinstonConfig(configService);
  },
  inject: [ThonnasConfigService],
};

