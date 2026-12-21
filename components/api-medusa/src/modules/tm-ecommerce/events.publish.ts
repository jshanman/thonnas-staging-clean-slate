// @intent api-medusa compiles CommonJS (Node16); @thonnas/contracts is ESM, so
// a type-only import needs an explicit resolution-mode attribute (TS1541).
import type { DomainEventEnvelope, ThonnasEvents } from '@thonnas/contracts' with { 'resolution-mode': 'import' }

/** Catalog commerce ids claimed by this slice (same strings as COMMERCE_EVENT_TYPES). */
export const TM_ECOMMERCE_EVENT_TYPES = {
  entitlementGranted: 'commerce.entitlement.granted',
  entitlementRevoked: 'commerce.entitlement.revoked',
  checkoutSucceeded: 'commerce.checkout.succeeded',
} as const

// @intent Re-export the portable contract type so callers never redeclare this shape locally
export type { DomainEventEnvelope, ThonnasEvents }

