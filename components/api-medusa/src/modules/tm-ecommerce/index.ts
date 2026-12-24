// @intent Public facade: Thonnas DTOs only — no mapper, no @medusajs exports.
export {
  CatalogNotFoundError,
  CatalogValidationError,
  parseCatalogQuery,
} from './catalog.errors'
export { createCatalogFacade, memoryCatalogStore } from './catalog.service'
export type { CatalogFacade } from './catalog.service'
export type {
  CatalogStore,
  CommerceChannel,
  CommerceProduct,
  CommerceSku,
  ListProductsInput,
  Page,
} from './catalog.types'
export { COMMERCE_CHANNELS } from './catalog.types'
export {
  CartConflictError,
  CartNotFoundError,
  CartValidationError,
  commerceErrorStatus,
} from './cart.errors'
export {
  CART_USECASE,
  createCartFacade,
  createCatalogSkuLookup,
  getSharedCartStore,
  memoryCartStore,
  redisCartStore,
} from './cart.service'
export type { CartFacade, SkuLookup } from './cart.service'
export type { CommerceCart, CommerceCartLine } from './cart.types'
export {
  CheckoutConflictError,
  CheckoutUnauthorizedError,
  CheckoutValidationError,
} from './checkout.errors'
export {
  CHECKOUT_USECASE,
  createCheckoutFacade,
  getSharedOrderStore,
  memoryOrderStore,
  redisOrderStore,
} from './checkout.service'
export type {
  CheckoutFacade,
  CommerceOrder,
  CommerceSubscription,
  SubscriptionStatus,
} from './checkout.service'
export { applyStripeFixture } from './checkout.webhook'
export { createMockPaymentProvider } from './payment.port'
export type { PaymentProviderPort } from './payment.port'
export {
  EntitlementForbiddenError,
  EntitlementUnauthorizedError,
} from './entitlement.errors'
export { bearerToken, verifyShopperJwt } from './entitlement.auth'
export {
  getSharedLedgerStore,
  hashConfirmationSecret,
  memoryLedgerStore,
  postgresLedgerStore,
} from './entitlement.ledger'
export { createEntitlementFacade } from './entitlement.service'
export type { EntitlementFacade } from './entitlement.service'
export { registerTmEcommerceGuestClaim } from './guest-claim'
export { TM_ECOMMERCE_EVENT_TYPES } from './events.publish'
export { ENTITLEMENT_USECASE } from './entitlement.types'
export type { CommerceEntitlement, CommerceSkuAccess } from './entitlement.types'
export {
  IapConflictError,
  IapUnauthorizedError,
  IapUnverifiedError,
  IapValidationError,
} from './iap.errors'
export { createIapFixture } from './iap.port'
export { createIapFacade } from './iap.service'
export type { IapFacade } from './iap.service'
export { IAP_USECASE } from './iap.types'
export type {
  IapRestoreInput,
  IapVerifyInput,
  IapVerifyResult,
} from './iap.types'


