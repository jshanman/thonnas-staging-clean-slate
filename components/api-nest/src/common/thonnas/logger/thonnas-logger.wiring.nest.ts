import type { DynamicModule, Provider } from '@nestjs/common';
import { THONNAS_CONTRACTS_LOGGER_IMPL } from '@/common/thonnas/thonnas-contracts.tokens';
import { NestThonnasLoggerAdapter } from './nest-thonnas-logger.adapter';

/**
 * **Thonnas strategy `observe.logging.structured`** — Nest `Logger` wiring for `THONNAS_CONTRACTS_LOGGER_IMPL`.
 *
 * **Installer:** Point `thonnas-logger.impl.ts` at this file (same export names as noop fallback).
 */
// @intent Export observe.logging.structured wiring beside NestThonnasLoggerAdapter
export const THONNAS_LOGGER_MODULE_IMPORTS: NonNullable<DynamicModule['imports']> = [];

export const THONNAS_LOGGER_PROVIDERS: Provider[] = [
  NestThonnasLoggerAdapter,
  {
    provide: THONNAS_CONTRACTS_LOGGER_IMPL,
    useExisting: NestThonnasLoggerAdapter,
  },
];

/** Aliases required when `ThonnasLoggerModule` imports IMPL from this file. */
export const THONNAS_LOGGER_MODULE_IMPORTS_IMPL = THONNAS_LOGGER_MODULE_IMPORTS;
export const THONNAS_LOGGER_PROVIDERS_IMPL = THONNAS_LOGGER_PROVIDERS;

