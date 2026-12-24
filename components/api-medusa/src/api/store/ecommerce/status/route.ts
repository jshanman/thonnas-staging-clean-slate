import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import {
  commerceErrorStatus,
  createCheckoutFacade,
  createMockPaymentProvider,
  getSharedCartStore,
  getSharedOrderStore,
} from '../../../../modules/tm-ecommerce'

function checkoutFacade() {
  return createCheckoutFacade({
    cartStore: getSharedCartStore(),
    orderStore: getSharedOrderStore(),
    payment: createMockPaymentProvider(),
  })
}

function headerSecret(req: MedusaRequest): string {
  const raw = req.headers['x-confirmation-secret']
  return Array.isArray(raw) ? raw[0] ?? '' : (raw ?? '')
}

function queryEmail(req: MedusaRequest): string {
  const raw = req.query?.email
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * GET /store/ecommerce/status
 * @usecase Checkout@1.0.0 [a1b2c3d4-e5f6-4789-a012-3456789abcde]
 * @action getGuestStatus
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    const out = await checkoutFacade().getGuestStatus(
      queryEmail(req),
      headerSecret(req),
    )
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

