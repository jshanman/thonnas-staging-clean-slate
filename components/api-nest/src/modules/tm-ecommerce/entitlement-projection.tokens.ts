// @usecase Entitlements@1.0.0
// @intent The tokens the host binds for the entitlement projection (the same convention as `tm-user-attribution`: one token file per module, no import of a host path). All three are bound
// by the host project; none is created here.

/** The process event consumer (`ThonnasEventConsumer`): the projection registers its two handlers on it. Without it nothing is consumed. */
export const TM_ECOMMERCE_EVENT_CONSUMER = 'TM_ECOMMERCE_EVENT_CONSUMER';

/** The `UserAttributesPort` of the project (tm-user's provider in the marketplace): the projection writes the `commerce` namespace through it and through nothing else. */
export const TM_ECOMMERCE_USER_ATTRIBUTES = 'TM_ECOMMERCE_USER_ATTRIBUTES';

/**
 * `true` turns the projection on. While another consumer still writes the `commerce` namespace (tm-user's legacy consumer, before the cut-over) it must stay `false`:
 * two writers would both write the namespace and both publish. The default is off.
 */
export const TM_ECOMMERCE_PROJECTION_ACTIVE = 'TM_ECOMMERCE_PROJECTION_ACTIVE';

