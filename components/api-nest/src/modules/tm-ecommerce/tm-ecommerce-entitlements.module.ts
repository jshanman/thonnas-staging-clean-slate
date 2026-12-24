import { Module } from '@nestjs/common';
import { EntitlementProjectionWiring } from './entitlement-projection.wiring';

/**
 * @usecase Entitlements@1.0.0
 * @intent The Nest module of the entitlement projection. It provides only the wiring; the host binds `TM_ECOMMERCE_EVENT_CONSUMER`, `TM_ECOMMERCE_USER_ATTRIBUTES` and
 * `TM_ECOMMERCE_PROJECTION_ACTIVE` (see `entitlement-projection.tokens.ts`).
 */
@Module({ providers: [EntitlementProjectionWiring], exports: [EntitlementProjectionWiring] })
export class TmEcommerceEntitlementsModule {}

