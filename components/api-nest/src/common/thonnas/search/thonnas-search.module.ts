import { Global, Module } from '@nestjs/common';
import { THONNAS_CONTRACTS_SEARCH_IMPL } from '../thonnas-contracts.tokens';
import {
  THONNAS_SEARCH_MODULE_IMPORTS_NOOP,
  THONNAS_SEARCH_PROVIDERS_NOOP,
} from './thonnas-search.noop';
// Installer: swap IMPL import path to vendor *.wiring.* (same export names) — see `thonnas-search.impl.ts`.
import {
  THONNAS_SEARCH_MODULE_IMPORTS_IMPL,
  THONNAS_SEARCH_PROVIDERS_IMPL,
} from './thonnas-search.impl';

const resolvedSearchImports =
  THONNAS_SEARCH_MODULE_IMPORTS_IMPL ?? THONNAS_SEARCH_MODULE_IMPORTS_NOOP;
const resolvedSearchProviders =
  THONNAS_SEARCH_PROVIDERS_IMPL ?? THONNAS_SEARCH_PROVIDERS_NOOP;

/**
 * Nest module for `THONNAS_CONTRACTS_SEARCH_IMPL`. Noop unless IMPL import path targets vendor wiring
 * (e.g. `search.fulltext`; OpenSearch is one reference impl — see `thonnas-search.impl.ts`).
 */
// @intent Resolve search wiring via IMPL path or undefined fallback from thonnas-search.impl
@Global()
@Module({
  imports: [...resolvedSearchImports],
  providers: [...resolvedSearchProviders],
  exports: [THONNAS_CONTRACTS_SEARCH_IMPL],
})
export class ThonnasSearchModule {}

