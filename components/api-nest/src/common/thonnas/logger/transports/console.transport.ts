import * as winston from 'winston';
import { TransportProvider } from './transport.interface';
import type { ThonnasConfigService } from '../../config/thonnas-config.service';

/**
 * Console transport — **enabled by default** (`logging.transports.console.enabled` defaults to true).
 */
// @intent Default human-readable colored logs to stdout
export class ConsoleTransportProvider implements TransportProvider {
  readonly name = 'console';

  isEnabled(configService: ThonnasConfigService): boolean {
    return configService.get<boolean>('logging.transports.console.enabled', true);
  }

  createTransports(configService: ThonnasConfigService): winston.transport {
    const level = configService.get<string>('logging.level', 'info');

    return new winston.transports.Console({
      level,
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        winston.format.printf(({ timestamp, level, message, context, ...meta }) => {
          let msg = `${timestamp} [${context || 'App'}] ${level}: ${message}`;
          if (Object.keys(meta).length > 0) {
            msg += ` ${JSON.stringify(meta)}`;
          }
          return msg;
        }),
      ),
    });
  }
}

