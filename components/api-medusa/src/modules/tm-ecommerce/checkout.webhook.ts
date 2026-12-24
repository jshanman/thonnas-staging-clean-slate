import type { CheckoutFacade } from './checkout.service'
import { CheckoutValidationError } from './checkout.errors'

export type StripeFixturePayload = {
  type?: string
  confirmationSecret?: string
  status?: string
}

const FIXTURE_TYPES = new Set([
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'invoice.paid',
  'invoice.payment_failed',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'charge.refunded',
])

/**
 * @intent Apply the Phase 3/4 verify fixture — not Stripe CLI.
 * Contract: { type, confirmationSecret, status? }
 */
export async function applyStripeFixture(
  facade: CheckoutFacade,
  body: StripeFixturePayload,
): Promise<void> {
  const type = body?.type
  const confirmationSecret = body?.confirmationSecret
  const status = body?.status
  if (!type || !FIXTURE_TYPES.has(type)) {
    throw new CheckoutValidationError(
      'type must be a supported payment_intent or subscription fixture',
    )
  }
  if (typeof confirmationSecret !== 'string' || !confirmationSecret) {
    throw new CheckoutValidationError('confirmationSecret is required')
  }
  if (
    type === 'customer.subscription.updated' &&
    status !== 'past_due' &&
    status !== 'expired'
  ) {
    throw new CheckoutValidationError('status must be past_due or expired')
  }
  await facade.applyWebhook({ type, confirmationSecret, status })
}

