import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  CatalogNotFoundError,
  CatalogValidationError,
  createCatalogFacade,
  parseCatalogQuery,
} from '../../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../../modules/tm-ecommerce/catalog.medusa-store'

/**
 * GET /store/ecommerce/products/:id
 * @usecase Catalog@1.0.0
 * @intent Public product detail + channel SKUs as contract DTOs.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const parsed = parseCatalogQuery(
      req.query as Record<string, unknown> | undefined,
    )
    const id = req.params.id
    if (!id) {
      throw new CatalogNotFoundError()
    }
    const facade = createCatalogFacade(createMedusaCatalogStore(req.scope))
    const product = await facade.getProduct(id, parsed.channel)
    res.status(200).json(product)
  } catch (err) {
    if (err instanceof CatalogValidationError) {
      res.status(400).json({ message: err.message })
      return
    }
    if (err instanceof CatalogNotFoundError) {
      res.status(404).json({ message: err.message })
      return
    }
    throw err
  }
}

