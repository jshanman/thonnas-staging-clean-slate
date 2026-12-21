import { Injectable } from '@nestjs/common';
import type { ThonnasAttributes, ThonnasLogger } from '@thonnas/contracts';

// @intent Default silent logger until wiring patch binds Nest or another sink
@Injectable()
export class NoopLoggerThonnasAdapter implements ThonnasLogger {
  debug(_message: string, _attributes?: ThonnasAttributes): void {}

  info(_message: string, _attributes?: ThonnasAttributes): void {}

  warn(_message: string, _attributes?: ThonnasAttributes): void {}

  error(_message: string, _attributes?: ThonnasAttributes): void {}
}

