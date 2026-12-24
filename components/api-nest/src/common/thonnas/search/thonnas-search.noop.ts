import type { DynamicModule, Provider } from '@nestjs/common';
import { THONNAS_CONTRACTS_SEARCH_IMPL } from '../thonnas-contracts.tokens';
import { NoopSearchThonnasAdapter } from './noop-search-thonnas.adapter';

/**
 * Default (bare component) noop search — portable `ThonnasTextSearch` binding, no `search.fulltext` backend.
 * Component-owned constants (not an installer patch target). Vendor integrations use `*.wiring.*` modules.
 *
 * **Thonnas strategy:** See `components/architecture-thonnas/spec/strategies/search.fulltext.json`.
 *
 * **Installer:** Point `thonnas-search.module.ts` IMPL imports at vendor wiring. Alternate: re-export from
 * `thonnas-search.impl.ts`.
 *
 * One search backend per component: only one IMPL import path should resolve to real wiring.
 */
// @intent Default noop ThonnasTextSearch; installers patch vendor *.wiring.* paths + module, not this file
export const THONNAS_SEARCH_MODULE_IMPORTS_NOOP: NonNullable<DynamicModule['imports']> = [];

export const THONNAS_SEARCH_PROVIDERS_NOOP: Provider[] = [
  NoopSearchThonnasAdapter,
  {
    provide: THONNAS_CONTRACTS_SEARCH_IMPL,
    useExisting: NoopSearchThonnasAdapter,
  },
];

