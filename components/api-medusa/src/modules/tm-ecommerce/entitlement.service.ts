import type { CatalogSkuRecord } from './catalog.types'
import { verifyShopperJwt } from './entitlement.auth'
import {
  hashConfirmationSecret,
  newLedgerId,
  type LedgerStore,
} from './entitlement.ledger'
import type { CommerceEntitlement } from './entitlement.types'
import { ENTITLEMENT_USECASE } from './entitlement.types'

export type EntitlementSkuLookup = {
  findSkuRecord(sku: string): Promise<CatalogSkuRecord | null>
}

export type EntitlementFacade = {
  getEntitlements(token: string): Promise<CommerceEntitlement>
  revokeBySecret(confirmationSecret: string): Promise<void>
}

/**
 * @usecase Entitlement@1.0.0 [7c4d8e2f-1a90-4b3c-8d5e-6f7a8b9c0d1e]
 * @intent Claim guest purchases onto a tm-user JWT and return owner permissionIds.
 */
export function createEntitlementFacade(input: {
  ledger: LedgerStore
  skuLookup: EntitlementSkuLookup
  jwtSecret?: string
}): EntitlementFacade {
  const { ledger, skuLookup, jwtSecret } = input

  async function permissionIdsFor(sku: string): Promise<string[]> {
    const record = await skuLookup.findSkuRecord(sku)
    return record?.permissionIds?.filter((id) => typeof id === 'string') ?? []
  }

  return {
    // @action claim
    // @action getEntitlements
    async getEntitlements(token) {
      void ENTITLEMENT_USECASE
      const { sub, email } = verifyShopperJwt(token, jwtSecret)
      const purchases = await ledger.listPurchasesByEmail(email)
      for (const purchase of purchases) {
        if (!purchase.userId) {
          await ledger.attachUserId(purchase.id, sub)
          purchase.userId = sub
        }
        if (purchase.userId !== sub) {
          continue
        }
        if (purchase.kind === 'one_time' && purchase.status === 'paid') {
          const ids = await permissionIdsFor(purchase.sku)
          for (const permissionId of ids) {
            await ledger.grantEntitlement({
              id: newLedgerId(),
              userId: sub,
              permissionId,
              sourcePurchaseId: purchase.id,
              sourceSubscriptionId: null,
            })
          }
        }
        if (purchase.kind === 'subscription') {
          const subRow = await ledger.getSubscriptionByPurchaseId(purchase.id)
          if (subRow?.status === 'active') {
            const ids = await permissionIdsFor(purchase.sku)
            for (const permissionId of ids) {
              await ledger.grantEntitlement({
                id: newLedgerId(),
                userId: sub,
                permissionId,
                sourcePurchaseId: purchase.id,
                sourceSubscriptionId: subRow.id,
              })
            }
          }
        }
      }
      const rows = await ledger.listEntitlementsByUserId(sub)
      const permissionIds = [...new Set(rows.map((row) => row.permissionId))]
      const skuAccess = purchases
        .filter((p) => p.userId === sub)
        .map((p) => ({
          sku: p.sku,
          active:
            p.kind === 'one_time'
              ? p.status === 'paid'
              : false,
        }))
      for (const purchase of purchases.filter((p) => p.userId === sub)) {
        if (purchase.kind === 'subscription') {
          const subRow = await ledger.getSubscriptionByPurchaseId(purchase.id)
          const access = skuAccess.find((a) => a.sku === purchase.sku)
          if (access) {
            access.active = subRow?.status === 'active'
          }
        }
      }
      return {
        userId: sub,
        permissionIds,
        skuAccess,
      }
    },

    // @action revoke
    async revokeBySecret(confirmationSecret) {
      const hash = hashConfirmationSecret(confirmationSecret)
      const purchase = await ledger.getPurchaseBySecretHash(hash)
      if (!purchase) {
        return
      }
      const subRow = await ledger.getSubscriptionByPurchaseId(purchase.id)
      if (subRow) {
        await ledger.revokeBySubscriptionId(subRow.id)
      }
      await ledger.revokeByPurchaseId(purchase.id)
    },
  }
}

