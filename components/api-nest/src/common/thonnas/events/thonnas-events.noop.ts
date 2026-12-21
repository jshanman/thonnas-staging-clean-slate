import type { DynamicModule, Provider } from '@nestjs/common';
import { THONNAS_CONTRACTS_EVENTS_IMPL } from '../thonnas-contracts.tokens';
import { NoopEventsThonnasAdapter } from './noop-events-thonnas.adapter';

/**
 * Default noop events — portable `ThonnasEvents` binding, no `comms.events.pub-sub` transport.
 * Component-owned (not an installer patch target). Vendor wiring lives in `*.wiring.*` files installers point at.
 *
 * **Thonnas strategy:** `comms.events.pub-sub` when IMPL import targets vendor wiring — see `thonnas-events.impl.ts`.
 */
// @intent Default noop ThonnasEvents; installers patch vendor *.wiring.* paths + module metadata
export const THONNAS_EVENTS_MODULE_IMPORTS_NOOP: NonNullable<DynamicModule['imports']> = [];

export const THONNAS_EVENTS_PROVIDERS_NOOP: Provider[] = [
  NoopEventsThonnasAdapter,
  {
    provide: THONNAS_CONTRACTS_EVENTS_IMPL,
    useExisting: NoopEventsThonnasAdapter,
  },
];

