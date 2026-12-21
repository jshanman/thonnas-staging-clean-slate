import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  bearerToken,
  CHECKOUT_USECASE,
  commerceErrorStatus,
  createCatalogSkuLookup,
  createCheckoutFacade,
  createMockPaymentProvider,
  getSharedCartStore,
  getSharedOrderStore,
  verifyShopperJwt,
} from '../../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../../modules/tm-ecommerce/catalog.medusa-store'

const payment = createMockPaymentProvider()

function checkoutFacade(req: MedusaRequest) {
  return createCheckoutFacade({
    cartStore: getSharedCartStore(),
    orderStore: getSharedOrderStore(),
    payment,
    skuLookup: createCatalogSkuLookup(createMedusaCatalogStore(req.scope)),
  })
}

// @intent Optional: an absent/invalid bearer token means guest checkout (no userId
// attached), not a request failure -- userId is only required to receive the
// cross-service entitlement grant later.
function shopperUserId(req: MedusaRequest): string | undefined {
  const token = bearerToken(
    (req.headers?.authorization ?? req.headers?.Authorization) as string | undefined,
  )
  if (!token) return undefined
  try {
    return verifyShopperJwt(token).sub
  } catch {
    return undefined
  }
}

/**
 * POST /store/ecommerce/checkout/subscription
 * @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde]
 * @action checkoutSubscription
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const body = (req.body ?? {}) as { cartId?: string; email?: string }
    const out = await checkoutFacade(req).checkoutSubscription({
      cartId: body.cartId ?? '',
      email: body.email ?? '',
      userId: shopperUserId(req),
    })
    res.status(200).json(out)
  } catch (err) {
    const status = commerceErrorStatus(err)
    if (status) {
      res.status(status).json({ message: (err as Error).message })
      return
    }
    throw err
  }
}

void CHECKOUT_USECASE

