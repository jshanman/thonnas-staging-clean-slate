import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  CART_USECASE,
  commerceErrorStatus,
  createCartFacade,
  createCatalogSkuLookup,
  getSharedCartStore,
} from '../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../modules/tm-ecommerce/catalog.medusa-store'

function cartFacade(req: MedusaRequest) {
  return createCartFacade(
    getSharedCartStore(),
    createCatalogSkuLookup(createMedusaCatalogStore(req.scope)),
  )
}

/**
 * POST /store/ecommerce/carts
 * @usecase Cart@1.0.0 [8f3c2a1e-4b67-4d90-9c1a-2e5f6a7b8c9d]
 * @action createCart
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const body = (req.body ?? {}) as { channel?: string }
    const cart = await cartFacade(req).createCart(body.channel as 'web')
    res.status(200).json(cart)
  } catch (err) {
    const status = commerceErrorStatus(err)
    if (status) {
      res.status(status).json({ message: (err as Error).message })
      return
    }
    throw err
  }
}

void CART_USECASE

