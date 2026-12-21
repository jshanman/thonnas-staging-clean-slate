import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  commerceErrorStatus,
  createCartFacade,
  createCatalogSkuLookup,
  getSharedCartStore,
} from '../../../../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../../../../modules/tm-ecommerce/catalog.medusa-store'

function cartFacade(req: MedusaRequest) {
  return createCartFacade(
    getSharedCartStore(),
    createCatalogSkuLookup(createMedusaCatalogStore(req.scope)),
  )
}

/**
 * DELETE /store/ecommerce/carts/:id/lines/:lineId
 * @usecase Cart@1.0.0 [8f3c2a1e-4b67-4d90-9c1a-2e5f6a7b8c9d]
 * @action removeLine
 */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  try {
    const cart = await cartFacade(req).removeLine(req.params.id, req.params.lineId)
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

