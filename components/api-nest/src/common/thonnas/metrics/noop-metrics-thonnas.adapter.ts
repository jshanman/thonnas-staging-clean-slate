import { Injectable } from '@nestjs/common';
import type { ThonnasAttributes, ThonnasMetrics } from '@thonnas/contracts';

// @intent Provide shared noop ThonnasMetrics until a vendor module patches wiring
@Injectable()
export class NoopMetricsThonnasAdapter implements ThonnasMetrics {
  recordCounter(_name: string, _value: number, _attributes?: ThonnasAttributes): void {
    return;
  }

  addEvent(_name: string, _attributes?: ThonnasAttributes): void {
    return;
  }
}

