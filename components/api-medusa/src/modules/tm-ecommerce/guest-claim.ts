import type { DomainEventEnvelope } from './events.publish'
import { TM_ECOMMERCE_EVENT_TYPES } from './events.publish'
import {
  newLedgerId,
  type LedgerStore,
} from './entitlement.ledger'
import type { EntitlementSkuLookup } from './entitlement.service'

export type UserRegisteredPayload = {
  userId: string
  email: string
  firstName?: string
}

export type GuestClaimEvents = {
  publish<T>(envelope: DomainEventEnvelope<T>): Promise<void>
}

export type GuestClaimConsumer = {
  register<T>(
    eventType: string,
    handler: (envelope: DomainEventEnvelope<T>) => Promise<void>,
  ): void
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** @intent Claim guest ledger rows onto user.registered without HTTP to Nest */
export function registerTmEcommerceGuestClaim(input: {
  consumer: GuestClaimConsumer
  ledger: LedgerStore
  skuLookup: EntitlementSkuLookup
  events: GuestClaimEvents
}): void {
  const { consumer, ledger, skuLookup, events } = input

  consumer.register<UserRegisteredPayload>(
    'user.registered',
    async (envelope) => {
      const userId = envelope.payload.userId
      const email = envelope.payload.email
      const firstName =
        typeof envelope.payload.firstName === 'string' ? envelope.payload.firstName.trim() : ''
      if (!userId || !email) return
      const purchases = await ledger.listPurchasesByEmail(email)
      for (const purchase of purchases) {
        if (purchase.userId) {
          if (purchase.userId !== userId) continue
          continue
        }
        await ledger.attachUserId(purchase.id, userId)
        if (purchase.kind === 'one_time' && purchase.status === 'paid') {
          const record = await skuLookup.findSkuRecord(purchase.sku)
          const permissionIds =
            record?.permissionIds?.filter((id) => typeof id === 'string') ?? []
          for (const permissionId of permissionIds) {
            await ledger.grantEntitlement({
              id: newLedgerId(),
              userId,
              permissionId,
              sourcePurchaseId: purchase.id,
              sourceSubscriptionId: null,
            })
          }
          if (permissionIds.length > 0) {
            await events.publish({
              eventType: TM_ECOMMERCE_EVENT_TYPES.entitlementGranted,
              aggregateId: userId,
              occurredAt: new Date().toISOString(),
              payload: {
                userId,
                email: normalizeEmail(email),
                permissionIds,
                sku: purchase.sku,
                sourcePurchaseId: purchase.id,
                claimWave: 'r3',
                ...(firstName ? { firstName } : {}),
              },
            })
          }
        }
      }
    },
  )
}


