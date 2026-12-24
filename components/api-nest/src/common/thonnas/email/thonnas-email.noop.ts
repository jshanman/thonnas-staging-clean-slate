import type { DynamicModule, Provider } from '@nestjs/common';
import { THONNAS_CONTRACTS_EMAIL_IMPL } from '../thonnas-contracts.tokens';
import { NoopEmailThonnasAdapter } from './noop-email-thonnas.adapter';

/**
 * Default noop transactional email — portable `ThonnasEmail` with no transport.
 * Vendor wiring ships as a `*.wiring.*` module that installers point the IMPL path at.
 */
// @intent Default noop ThonnasEmail; installers patch *.wiring.* IMPL import in module
export const THONNAS_EMAIL_MODULE_IMPORTS_NOOP: NonNullable<DynamicModule['imports']> = [];

export const THONNAS_EMAIL_PROVIDERS_NOOP: Provider[] = [
  NoopEmailThonnasAdapter,
  {
    provide: THONNAS_CONTRACTS_EMAIL_IMPL,
    useExisting: NoopEmailThonnasAdapter,
  },
];

