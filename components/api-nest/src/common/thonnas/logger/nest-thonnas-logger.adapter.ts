import { Injectable, Logger } from '@nestjs/common';
import type { ThonnasAttributes, ThonnasLogger } from '@thonnas/contracts';

/**
 * `THONNAS_CONTRACTS_LOGGER_IMPL` for **`observe.logging.structured`** — bridges `ThonnasLogger` to Nest `Logger`.
 * Wire via `thonnas-logger.wiring.nest.ts` (see `thonnas-logger.impl.ts`).
 */
// @intent Bridge ThonnasLogger to Nest Logger for portable defaults (Winston remains separate via ThonnasLoggerModule)
@Injectable()
export class NestThonnasLoggerAdapter implements ThonnasLogger {
  private readonly logger = new Logger(NestThonnasLoggerAdapter.name);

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

