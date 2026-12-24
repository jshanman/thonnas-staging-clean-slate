import { Injectable } from '@nestjs/common';
import type { DomainEventEnvelope, ThonnasEvents } from '@thonnas/contracts';

// @intent Default no-op publisher until an installer wires a real broker adapter
@Injectable()
export class NoopEventsThonnasAdapter implements ThonnasEvents {
  async publish<T>(_envelope: DomainEventEnvelope<T>): Promise<void> {
    return;
  }
}

