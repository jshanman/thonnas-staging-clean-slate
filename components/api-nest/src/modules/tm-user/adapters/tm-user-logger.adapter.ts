import { Injectable, Logger } from '@nestjs/common';
import type { ThonnasAttributes, ThonnasLogger } from '@thonnas/contracts';

// @intent Map ThonnasLogger calls to Nest Logger with stable tm-user context
@Injectable()
export class TmUserLoggerAdapter implements ThonnasLogger {
  private readonly logger = new Logger(TmUserLoggerAdapter.name);

  debug(message: string, attributes?: ThonnasAttributes): void {
    this.logger.debug(this.format(message, attributes));
  }

  info(message: string, attributes?: ThonnasAttributes): void {
    this.logger.log(this.format(message, attributes));
  }

  warn(message: string, attributes?: ThonnasAttributes): void {
    this.logger.warn(this.format(message, attributes));
  }

  error(message: string, attributes?: ThonnasAttributes): void {
    this.logger.error(this.format(message, attributes));
  }

  private format(message: string, attributes?: ThonnasAttributes): string {
    if (!attributes || Object.keys(attributes).length === 0) {
      return message;
    }
    return `${message} ${JSON.stringify(attributes)}`;
  }
}

