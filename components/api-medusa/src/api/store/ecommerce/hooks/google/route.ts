import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  commerceErrorStatus,
  createCatalogSkuLookup,
  createEntitlementFacade,
  createIapFacade,
  getSharedLedgerStore,
  IAP_USECASE,
} from '../../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../../modules/tm-ecommerce/catalog.medusa-store'

/**
 * POST /store/ecommerce/hooks/google
 * @usecase IapVerify@1.0.0 [9e5f0a1b-2c3d-4e5f-6a7b-8c9d0e1f2a3b]
 * @action applyNotification
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const catalog = createMedusaCatalogStore(req.scope)
    const ledger = getSharedLedgerStore()
    const facade = createIapFacade({
      ledger,
      skuLookup: createCatalogSkuLookup(catalog),
      catalog,
      entitlements: createEntitlementFacade({
        ledger,
        skuLookup: createCatalogSkuLookup(catalog),
      }),
    })
    await facade.applyIapNotification(req.body ?? {}, 'google')
    res.status(200).json({ ok: true })
  } catch (err) {
    const status = commerceErrorStatus(err)
    if (status) {
      res.status(status).json({ message: (err as Error).message })
      return
    }
    throw err
  }
}

void IAP_USECASE

