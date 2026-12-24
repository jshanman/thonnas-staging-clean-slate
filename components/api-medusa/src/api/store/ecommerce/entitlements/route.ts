import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  bearerToken,
  commerceErrorStatus,
  createCatalogSkuLookup,
  createEntitlementFacade,
  ENTITLEMENT_USECASE,
  getSharedLedgerStore,
} from '../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../modules/tm-ecommerce/catalog.medusa-store'

/**
 * GET /store/ecommerce/entitlements
 * @usecase Entitlement@1.0.0 [7c4d8e2f-1a90-4b3c-8d5e-6f7a8b9c0d1e]
 * @action getEntitlements
 * @intent Owner-self claim + read. Missing Bearer → 401. Other JWT → 200 empty.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const token = bearerToken(
      (req.headers?.authorization ?? req.headers?.Authorization) as
        | string
        | undefined,
    )
    const facade = createEntitlementFacade({
      ledger: getSharedLedgerStore(),
      skuLookup: createCatalogSkuLookup(createMedusaCatalogStore(req.scope)),
    })
    const body = await facade.getEntitlements(token)
    res.status(200).json(body)
  } catch (err) {
    const status = commerceErrorStatus(err)
    if (status) {
      res.status(status).json({ message: (err as Error).message })
      return
    }
    throw err
  }
}

void ENTITLEMENT_USECASE

