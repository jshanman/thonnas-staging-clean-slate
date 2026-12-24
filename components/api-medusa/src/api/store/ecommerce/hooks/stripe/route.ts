import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  applyStripeFixture,
  commerceErrorStatus,
  createCatalogSkuLookup,
  createCheckoutFacade,
  createEntitlementFacade,
  createMockPaymentProvider,
  getSharedCartStore,
  getSharedLedgerStore,
  getSharedOrderStore,
} from '../../../../../modules/tm-ecommerce'
import { createMedusaCatalogStore } from '../../../../../modules/tm-ecommerce/catalog.medusa-store'
import { getThonnasEvents } from '../../../../../common/thonnas/events/thonnas-events'

async function checkoutFacade(req: MedusaRequest) {
  const ledger = getSharedLedgerStore()
  // @intent Real catalog-backed lookup, same as every other ecommerce route -- a stub that
  // always returns null here makes permissionIdsFor() always empty, which makes
  // publishGranted()'s `permissionIds.length === 0` guard always short-circuit regardless
  // of whether an events transport is wired.
  const skuLookup = createCatalogSkuLookup(createMedusaCatalogStore(req.scope))
  return createCheckoutFacade({
    cartStore: getSharedCartStore(),
    orderStore: getSharedOrderStore(),
    payment: createMockPaymentProvider(),
    ledger,
    skuLookup,
    entitlements: createEntitlementFacade({
      ledger,
      skuLookup,
    }),
    // @intent Wire the publish-side so a successful payment actually propagates
    // commerce.entitlement.granted/revoked, regardless of which (if any)
    // comms.events.pub-sub transport module is installed.
    events: await getThonnasEvents(),
  })
}

/**
 * POST /store/ecommerce/hooks/stripe
 * @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde]
 * @action applyWebhook
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  try {
    await applyStripeFixture(
      await checkoutFacade(req),
      (req.body ?? {}) as {
        type?: string
        confirmationSecret?: string
        status?: string
      },
    )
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

