import { Global, Module } from '@nestjs/common';
import {
  THONNAS_EVENTS_MODULE_IMPORTS_NOOP,
  THONNAS_EVENTS_PROVIDERS_NOOP,
} from './thonnas-events.noop';
// Installer: swap IMPL path to vendor *.wiring.* — see `thonnas-events.impl.ts`.
import {
  THONNAS_EVENTS_MODULE_IMPORTS_IMPL,
  THONNAS_EVENTS_PROVIDERS_IMPL,
} from './thonnas-events.impl';
import { resolveThonnasEventsExports } from './resolve-thonnas-events-exports';

const resolvedEventsImports =
  THONNAS_EVENTS_MODULE_IMPORTS_IMPL ?? THONNAS_EVENTS_MODULE_IMPORTS_NOOP;
const resolvedEventsProviders =
  THONNAS_EVENTS_PROVIDERS_IMPL ?? THONNAS_EVENTS_PROVIDERS_NOOP;

/**
 * Nest module for `THONNAS_CONTRACTS_EVENTS_IMPL`. Noop unless IMPL import targets vendor wiring
 * implementing the `comms.events.pub-sub` strategy (see `thonnas-events.impl.ts`).
 */
// @intent Resolve events wiring via IMPL path or noop fallback
@Global()
@Module({
  imports: [...resolvedEventsImports],
  providers: [...resolvedEventsProviders],
  exports: resolveThonnasEventsExports(resolvedEventsImports, resolvedEventsProviders),
})
export class ThonnasEventsModule {}

