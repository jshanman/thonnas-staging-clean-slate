import * as winston from 'winston';
import { TransportProvider } from './transport.interface';
import type { ThonnasConfigService } from '../../config/thonnas-config.service';

/**
 * Rotating file transports (application, errors, client-errors filter).
 */
// @intent File sinks for production-style persistence alongside console
export class FileTransportProvider implements TransportProvider {
  readonly name = 'file';

  isEnabled(configService: ThonnasConfigService): boolean {
    return configService.get<boolean>('logging.transports.file.enabled', true);
  }

  createTransports(configService: ThonnasConfigService): winston.transport[] {
    const directory = configService.get<string>('logging.transports.file.directory', 'logs');
    const maxSize = configService.get<number>('logging.transports.file.maxSize', 10485760);
    const maxFiles = configService.get<number>('logging.transports.file.maxFiles', 10);
    const level = configService.get<string>('logging.level', 'info');

    const baseFormat = winston.format.combine(
      winston.format.timestamp(),
      winston.format.errors({ stack: true }),
      winston.format.json(),
    );

    const transports: winston.transport[] = [];

    transports.push(
      new winston.transports.File({
        filename: `${directory}/client-errors.log`,
        level: 'error',
        maxsize: maxSize,
        maxFiles: Math.min(maxFiles, 5),
        tailable: true,
        format: winston.format.combine(
          winston.format((info) => {
            return info.context === 'ClientErrors' ? info : false;
          })(),
          baseFormat,
        ),
      }),
    );

    transports.push(
      new winston.transports.File({
        filename: `${directory}/application.log`,
        level,
        maxsize: maxSize,
        maxFiles,
        tailable: true,
        format: baseFormat,
      }),
    );

    transports.push(
      new winston.transports.File({
        filename: `${directory}/error.log`,
        level: 'error',
        maxsize: maxSize,
        maxFiles: Math.min(maxFiles, 5),
        tailable: true,
        format: baseFormat,
      }),
    );

    return transports;
  }
}

