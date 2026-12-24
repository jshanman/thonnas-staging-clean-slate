import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  commerceErrorStatus,
  createCartFacade,
  createCatalogSkuLookup,
  getSharedCartStore,
} from '../../../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../../../modules/tm-ecommerce/catalog.medusa-store'

function cartFacade(req: MedusaRequest) {
  return createCartFacade(
    getSharedCartStore(),
    createCatalogSkuLookup(createMedusaCatalogStore(req.scope)),
  )
}

/**
 * POST /store/ecommerce/carts/:id/lines
 * @usecase Cart@1.0.0 [8f3c2a1e-4b67-4d90-9c1a-2e5f6a7b8c9d]
 * @action addLine
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const body = (req.body ?? {}) as { sku?: string; quantity?: number }
    const cart = await cartFacade(req).addLine(
      req.params.id,
      body.sku ?? '',
      Number(body.quantity ?? 0),
    )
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

