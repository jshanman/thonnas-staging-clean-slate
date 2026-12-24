import * as winston from 'winston';
import { TransportProvider } from './transport.interface';
import { ConfigThonnasService } from '../../config-thonnas/config-thonnas.service';

/**
 * File Transport Implementation
 * 
 * Creates multiple file transports:
 * 1. client-errors.log - Filtered for ClientErrors context only
 * 2. application.log - All application logs
 * 3. error.log - All error-level logs
 * 
 * Configuration:
 * - logging.transports.file.enabled: Enable/disable file logging
 * - logging.transports.file.directory: Base directory for log files
 * - logging.transports.file.maxSize: Max file size in bytes
 * - logging.transports.file.maxFiles: Max number of rotated files
 */
export class FileTransportProvider implements TransportProvider {
  readonly name = 'file';

  isEnabled(configService: ConfigThonnasService): boolean {
    return configService.get<boolean>('logging.transports.file.enabled', true);
  }

  createTransports(configService: ConfigThonnasService): winston.transport[] {
    const directory = configService.get<string>('logging.transports.file.directory', 'logs');
    const maxSize = configService.get<number>('logging.transports.file.maxSize', 10485760); // 10MB
    const maxFiles = configService.get<number>('logging.transports.file.maxFiles', 10);
    const level = configService.get<string>('logging.level', 'info');

    const baseFormat = winston.format.combine(
      winston.format.timestamp(),
      winston.format.errors({ stack: true }),
      winston.format.json(),
    );

    const transports: winston.transport[] = [];

    // 1. Client errors file (filtered by context)
    transports.push(
      new winston.transports.File({
        filename: `${directory}/client-errors.log`,
        level: 'error',
        maxsize: maxSize,
        maxFiles: Math.min(maxFiles, 5), // Fewer files for client errors
        tailable: true,
        format: winston.format.combine(
          winston.format((info) => {
            // Filter to only log entries with context 'ClientErrors'
            return info.context === 'ClientErrors' ? info : false;
          })(),
          baseFormat,
        ),
      }),
    );

    // 2. All application logs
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

    // 3. Error-level logs only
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
