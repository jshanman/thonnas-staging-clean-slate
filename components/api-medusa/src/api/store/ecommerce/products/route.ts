import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  CatalogValidationError,
  createCatalogFacade,
  parseCatalogQuery,
} from '../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../modules/tm-ecommerce/catalog.medusa-store'

/**
 * GET /store/ecommerce/products
 * @usecase Catalog@1.0.0
 * @intent Public channel-aware product list/search as Page<CommerceProduct>.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const parsed = parseCatalogQuery(
      req.query as Record<string, unknown> | undefined,
    )
    const facade = createCatalogFacade(createMedusaCatalogStore(req.scope))
    const page = await facade.listProducts({
      channel: parsed.channel,
      query: parsed.q,
      page: parsed.page,
      limit: parsed.limit,
    })
    res.status(200).json(page)
  } catch (err) {
    if (err instanceof CatalogValidationError) {
      res.status(400).json({ message: err.message })
      return
    }
    throw err
  }
}

