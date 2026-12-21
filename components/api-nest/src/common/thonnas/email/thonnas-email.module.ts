import { Global, Module } from '@nestjs/common';
import { THONNAS_CONTRACTS_EMAIL_IMPL } from '../thonnas-contracts.tokens';
import {
  THONNAS_EMAIL_MODULE_IMPORTS_NOOP,
  THONNAS_EMAIL_PROVIDERS_NOOP,
} from './thonnas-email.noop';
// Installer: swap IMPL path to a vendor `*.wiring.*` file or keep `./thonnas-email.impl`.
import {
  THONNAS_EMAIL_MODULE_IMPORTS_IMPL,
  THONNAS_EMAIL_PROVIDERS_IMPL,
} from './thonnas-email.impl';

const resolvedEmailImports =
  THONNAS_EMAIL_MODULE_IMPORTS_IMPL ?? THONNAS_EMAIL_MODULE_IMPORTS_NOOP;
const resolvedEmailProviders =
  THONNAS_EMAIL_PROVIDERS_IMPL ?? THONNAS_EMAIL_PROVIDERS_NOOP;

/**
 * Nest module for `THONNAS_CONTRACTS_EMAIL_IMPL`. Bare components use undefined IMPL in
 * `thonnas-email.impl.ts` (see impl header) and fall back to the noop adapter.
 */
// @intent Resolve email contract via IMPL path or noop fallback
@Global()
@Module({
  imports: [...resolvedEmailImports],
  providers: [...resolvedEmailProviders],
  exports: [THONNAS_CONTRACTS_EMAIL_IMPL],
})
export class ThonnasEmailModule {}

