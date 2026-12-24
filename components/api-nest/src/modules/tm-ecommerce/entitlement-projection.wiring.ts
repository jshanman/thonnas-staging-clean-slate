import { Inject, Injectable, Optional } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import type { ThonnasEventConsumer, UserAttributesPort } from '@thonnas/contracts';
import { registerEntitlementProjection } from './entitlements/commerce-projection';
import { TM_ECOMMERCE_EVENT_CONSUMER, TM_ECOMMERCE_PROJECTION_ACTIVE, TM_ECOMMERCE_USER_ATTRIBUTES } from './entitlement-projection.tokens';

/**
 * @usecase Entitlements@1.0.0
 * @intent Register the two entitlement handlers on the process consumer before polling starts. Off unless the host binds `TM_ECOMMERCE_PROJECTION_ACTIVE` to `true` (the cut-over switch:
 * exactly one writer of the `commerce` namespace); without a consumer nothing is consumed; an ACTIVE projection without the attributes port stops the start instead of dropping events.
 */
@Injectable()
export class EntitlementProjectionWiring implements OnModuleInit {
  constructor(
    @Optional() @Inject(TM_ECOMMERCE_EVENT_CONSUMER) private readonly consumer?: ThonnasEventConsumer,
    @Optional() @Inject(TM_ECOMMERCE_USER_ATTRIBUTES) private readonly attributes?: UserAttributesPort,
    @Optional() @Inject(TM_ECOMMERCE_PROJECTION_ACTIVE) private readonly active?: boolean,
  ) {}

  onModuleInit(): void {
    if (this.active !== true || !this.consumer) return;
    if (!this.attributes) throw new Error(`The entitlement projection is active and needs ${TM_ECOMMERCE_USER_ATTRIBUTES}`);
    registerEntitlementProjection({ consumer: this.consumer, attributes: this.attributes, active: true });
  }
}

