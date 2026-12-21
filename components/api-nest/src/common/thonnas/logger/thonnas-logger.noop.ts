import type { DynamicModule, Provider } from '@nestjs/common';
import { THONNAS_CONTRACTS_LOGGER_IMPL } from '../thonnas-contracts.tokens';
import { NoopLoggerThonnasAdapter } from './noop-logger-thonnas.adapter';

/**
 * Default noop logger — portable `ThonnasLogger` binding, no `observe.logging.structured` sink.
 * Component-owned (not an installer patch target). Nest-backed wiring lives in `thonnas-logger.wiring.nest.ts`.
 *
 * **Thonnas strategy:** `observe.logging.structured` when IMPL import targets vendor wiring — see `thonnas-logger.impl.ts`.
 */
// @intent Default noop ThonnasLogger; installers patch vendor *.wiring.* paths + module metadata
export const THONNAS_LOGGER_MODULE_IMPORTS_NOOP: NonNullable<DynamicModule['imports']> = [];

export const THONNAS_LOGGER_PROVIDERS_NOOP: Provider[] = [
  NoopLoggerThonnasAdapter,
  {
    provide: THONNAS_CONTRACTS_LOGGER_IMPL,
    useExisting: NoopLoggerThonnasAdapter,
  },
];

