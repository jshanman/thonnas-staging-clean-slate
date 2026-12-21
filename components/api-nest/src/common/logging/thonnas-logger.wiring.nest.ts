import type { DynamicModule, Provider } from '@nestjs/common';
import { THONNAS_CONTRACTS_LOGGER_IMPL } from '@/common/thonnas/thonnas-contracts.tokens';
import { NestTmLoggerAdapter } from './nest-tm-logger.adapter';

/**
 * **Thonnas strategy `observe.logging.structured`** — Nest `Logger` wiring for `THONNAS_CONTRACTS_LOGGER_IMPL`.
 *
 * **Installer:** In `thonnas-logger.module.ts`, set IMPL imports to this path (same export names as `thonnas-logger.impl`).
 */
// @intent Export observe.logging.structured wiring beside NestTmLoggerAdapter
export const THONNAS_LOGGER_MODULE_IMPORTS: NonNullable<DynamicModule['imports']> = [];

export const THONNAS_LOGGER_PROVIDERS: Provider[] = [
  NestTmLoggerAdapter,
  {
    provide: THONNAS_CONTRACTS_LOGGER_IMPL,
    useExisting: NestTmLoggerAdapter,
  },
];

/** Aliases required when `ThonnasLoggerModule` imports IMPL from this file. */
export const THONNAS_LOGGER_MODULE_IMPORTS_IMPL = THONNAS_LOGGER_MODULE_IMPORTS;
export const THONNAS_LOGGER_PROVIDERS_IMPL = THONNAS_LOGGER_PROVIDERS;

