import type { DynamicModule, Provider } from '@nestjs/common';

/**
 * Default IMPL hook: `undefined` so `ThonnasEventsModule` falls back to `thonnas-events.noop.ts`.
 * Swap **`thonnas-events.module.ts` IMPL import path** to a vendor `*.wiring.*` file (installer-owned patch)
 * implementing the `comms.events.pub-sub` strategy.
 */
// @intent Stable undefined IMPL until module import targets vendor wiring
export const THONNAS_EVENTS_MODULE_IMPORTS_IMPL:
  | NonNullable<DynamicModule['imports']>
  | undefined = undefined;

export const THONNAS_EVENTS_PROVIDERS_IMPL: Provider[] | undefined = undefined;

