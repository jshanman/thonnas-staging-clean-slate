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

function iapFacade(req: MedusaRequest) {
  const ledger = getSharedLedgerStore()
  const catalog = createMedusaCatalogStore(req.scope)
  return createIapFacade({
    ledger,
    skuLookup: createCatalogSkuLookup(catalog),
    catalog,
    entitlements: createEntitlementFacade({
      ledger,
      skuLookup: createCatalogSkuLookup(catalog),
    }),
  })
}

/**
 * POST /store/ecommerce/iap/verify
 * @usecase IapVerify@1.0.0 [9e5f0a1b-2c3d-4e5f-6a7b-8c9d0e1f2a3b]
 * @action verify
 * @intent Local fixture verify. Email or Bearer. No publishable key.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    const body = (req.body ?? {}) as {
      channel?: string
      sku?: string
      email?: string
      storePayload?: unknown
    }
    const token = bearerToken(
      (req.headers?.authorization ?? req.headers?.Authorization) as
        | string
        | undefined,
    )
    const out = await iapFacade(req).verifyIap({
      channel: body.channel as 'ios' | 'android',
      sku: body.sku,
      email: body.email,
      userJwt: token || undefined,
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

