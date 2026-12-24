import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  bearerToken,
  commerceErrorStatus,
  createCatalogSkuLookup,
  createEntitlementFacade,
  createIapFacade,
  getSharedLedgerStore,
  IAP_USECASE,
} from '../../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../../modules/tm-ecommerce/catalog.medusa-store'

/**
 * POST /store/ecommerce/iap/restore
 * @usecase IapVerify@1.0.0 [9e5f0a1b-2c3d-4e5f-6a7b-8c9d0e1f2a3b]
 * @action restore
 * @intent JWT owner restore. Missing Bearer → 401.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const body = (req.body ?? {}) as {
      channel?: string
      storePayload?: unknown
    }
    const token = bearerToken(
      (req.headers?.authorization ?? req.headers?.Authorization) as
        | string
        | undefined,
    )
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
    const out = await facade.restoreIap({
      channel: body.channel as 'ios' | 'android',
      userJwt: token,
      storePayload: body.storePayload,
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

void IAP_USECASE

