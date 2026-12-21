import { WinstonModuleOptions } from 'nest-winston';
import * as winston from 'winston';
import { TransportFactory } from './transport.factory';
import { ConfigThonnasService } from '../config-thonnas/config-thonnas.service';

/**
 * Winston Logger Configuration Factory
 * 
 * Uses a pluggable transport system to configure Winston logging.
 * Transports are automatically discovered and enabled based on configuration.
 * 
 * Configuration-based transport activation:
 * - Set logging.transports.{name}.enabled: true/false in config
 * - Each transport has its own configuration section
 * 
 * To add a new transport:
 * 1. Create a new transport provider in transports/ directory
 * 2. Register it in TransportFactory.DEFAULT_PROVIDERS
 * 3. Add configuration in default.json
 * 
 * Example:
 * ```json
 * {
 *   "logging": {
 *     "level": "info",
 *     "transports": {
 *       "console": { "enabled": true },
 *       "file": { "enabled": true, "directory": "logs" },
 *       "cloudwatch": { "enabled": false }
 *     }
 *   }
 * }
 * 
 */
export function createWinstonConfig(configService: ConfigThonnasService): WinstonModuleOptions {
  // Create transport factory and get all enabled transports
  const transportFactory = new TransportFactory();
  const transports = transportFactory.createTransports(configService);

  // Get configuration for exception/rejection handlers
  const logDirectory = configService.get<string>(
    'logging.transports.file.directory',
    'logs',
  );

  return {
    transports,
    // Handle uncaught exceptions
    exceptionHandlers: [
      new winston.transports.File({
        filename: `${logDirectory}/exceptions.log`,
      }),
    ],
    // Handle unhandled promise rejections
    rejectionHandlers: [
      new winston.transports.File({
        filename: `${logDirectory}/rejections.log`,
      }),
    ],
  };
}

/**
 * Winston Module Configuration Factory
 * 
 * This can be used with WinstonModule.forRootAsync() in AppModule
 */
export const winstonModuleConfig = {
  useFactory: (configService: ConfigThonnasService): WinstonModuleOptions => {
    return createWinstonConfig(configService);
  },
  inject: [ConfigThonnasService],
};
