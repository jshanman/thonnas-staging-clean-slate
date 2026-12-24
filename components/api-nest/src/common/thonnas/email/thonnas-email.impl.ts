/**
 * IMPL hook for `ThonnasEmailModule`.
 *
 * **Bare component:** export `undefined` for both constants so the contract module falls back to the noop adapter.
 *
 * **Installers:** point this file (or the module IMPL import path) at a vendor `*.wiring.*` module that exports
 * `THONNAS_EMAIL_MODULE_IMPORTS_IMPL` / `THONNAS_EMAIL_PROVIDERS_IMPL` for the chosen email strategy.
 */
// @intent Stable undefined IMPL until an installer wires a real email adapter
import type { DynamicModule, Provider } from '@nestjs/common';

export const THONNAS_EMAIL_MODULE_IMPORTS_IMPL:
  | NonNullable<DynamicModule['imports']>
  | undefined = undefined;

export const THONNAS_EMAIL_PROVIDERS_IMPL: Provider[] | undefined = undefined;

