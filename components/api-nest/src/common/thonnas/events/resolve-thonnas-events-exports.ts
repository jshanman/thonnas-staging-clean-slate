import type { DynamicModule, Provider } from '@nestjs/common';
import { THONNAS_CONTRACTS_EVENTS_IMPL } from '../thonnas-contracts.tokens';

/**
 * Nest only allows exporting a token that this module provides. Vendor IMPL
 * files may import a feature module that already binds the token and leave
 * `*_PROVIDERS_IMPL` empty — re-export those imports instead of the token.
 */
export function resolveThonnasEventsExports(
  imports: NonNullable<DynamicModule['imports']>,
  providers: Provider[],
) {
  return [
    ...(providers.length > 0 ? [THONNAS_CONTRACTS_EVENTS_IMPL] : []),
    ...imports,
  ];
}

