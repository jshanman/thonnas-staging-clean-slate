import * as winston from 'winston';
import { TransportProvider } from './transport.interface';
import { ConfigThonnasService } from '../../config-thonnas/config-thonnas.service';

/**
 * Console Transport Implementation
 * 
 * Logs all messages to console with colorization and human-readable format
 * Enabled by default in all environments
 */
export class ConsoleTransportProvider implements TransportProvider {
  readonly name = 'console';

  isEnabled(configService: ConfigThonnasService): boolean {
    return configService.get<boolean>('logging.transports.console.enabled', true);
  }

  createTransports(configService: ConfigThonnasService): winston.transport {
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
