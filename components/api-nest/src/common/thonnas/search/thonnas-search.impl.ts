import type { DynamicModule, Provider } from '@nestjs/common';

/**
 * Default IMPL hook: `undefined` so `ThonnasSearchModule` falls back to `thonnas-search.noop.ts`.
 * Component-owned stub (not installer-patch wiring); swap **import path** in `thonnas-search.module.ts` to vendor
 * `*.wiring.*` files that installers add or replace.
 *
 * **Installer — preferred:** In `thonnas-search.module.ts`, change the import path for
 * `THONNAS_SEARCH_MODULE_IMPORTS_IMPL` / `THONNAS_SEARCH_PROVIDERS_IMPL` from this file to **whatever vendor
 * wiring module** implements `search.fulltext` (e.g. `search-opensearch`). The target **must** export those
 * two symbol names with non-undefined values.
 */
// @intent Stable undefined IMPL until module import targets vendor wiring
export const THONNAS_SEARCH_MODULE_IMPORTS_IMPL:
  | NonNullable<DynamicModule['imports']>
  | undefined = undefined;

export const THONNAS_SEARCH_PROVIDERS_IMPL: Provider[] | undefined = undefined;

