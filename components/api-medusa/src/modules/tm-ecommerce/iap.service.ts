import type { CatalogSkuRecord, CatalogStore } from './catalog.types'
import { verifyShopperJwt } from './entitlement.auth'
import {
  hashConfirmationSecret,
  newLedgerId,
  type LedgerStore,
} from './entitlement.ledger'
import type { EntitlementFacade } from './entitlement.service'
import type { CommerceEntitlement } from './entitlement.types'
import { IapUnauthorizedError, IapValidationError } from './iap.errors'
import { createIapFixture, type IapStorePort, type IapVerified } from './iap.port'
import { IAP_USECASE, type IapChannel, type IapProvider, type IapRestoreInput, type IapVerifyInput, type IapVerifyResult } from './iap.types'

export type IapFacade = {
  verifyIap(input: IapVerifyInput): Promise<IapVerifyResult>
  restoreIap(input: IapRestoreInput): Promise<CommerceEntitlement>
  applyIapNotification(
    payload: unknown,
    expectedProvider: IapProvider,
  ): Promise<void>
}

export type IapSkuLookup = {
  findSkuRecord(sku: string): Promise<CatalogSkuRecord | null>
}

/**
 * @usecase IapVerify@1.0.0 [9e5f0a1b-2c3d-4e5f-6a7b-8c9d0e1f2a3b]
 * @intent Persist fixture IAP purchases to the ledger and grant via existing claim.
 */
export function createIapFacade(input: {
  ledger: LedgerStore
  skuLookup: IapSkuLookup
  catalog: CatalogStore
  entitlements: EntitlementFacade
  store?: IapStorePort
  jwtSecret?: string
}): IapFacade {
  const {
    ledger,
    skuLookup,
    catalog,
    entitlements,
    store = createIapFixture(),
    jwtSecret,
  } = input

  function iapSecretHash(provider: string, providerRef: string): string {
    return hashConfirmationSecret(`${provider}:${providerRef}`)
  }

  async function resolveSku(
    channel: IapChannel,
    sku?: string,
  ): Promise<CatalogSkuRecord> {
    const code = sku?.trim()
    if (code) {
      const byCode = await skuLookup.findSkuRecord(code)
      if (byCode) {
        return byCode
      }
    }
    const records = await catalog.list()
    for (const product of records) {
      for (const row of product.skus) {
        if (code && row.sku === code) {
          return row
        }
        const storeId =
          channel === 'ios'
            ? row.storeIds?.ios?.appleProductId
            : row.storeIds?.android?.googleProductId
        if (code && storeId === code) {
          return row
        }
      }
    }
    throw new IapValidationError('SKU is not sold on this IAP channel')
  }

  async function persistVerified(
    verified: IapVerified,
    email: string,
    skuHint?: string,
  ): Promise<string> {
    const existing = await ledger.getPurchaseByProviderRef(
      verified.provider,
      verified.providerRef,
    )
    if (existing) {
      return existing.id
    }
    const sku = await resolveSku(
      verified.channel,
      skuHint || verified.sku,
    )
    const purchaseId = newLedgerId()
    await ledger.savePurchase({
      id: purchaseId,
      email,
      userId: null,
      sku: sku.sku,
      channel: verified.channel,
      kind: verified.kind === 'subscription' || sku.paymentKind === 'subscription'
        ? 'subscription'
        : 'one_time',
      provider: verified.provider,
      providerRef: verified.providerRef,
      status: 'paid',
      confirmationSecretHash: iapSecretHash(
        verified.provider,
        verified.providerRef,
      ),
    })
    const saved = await ledger.getPurchaseByProviderRef(
      verified.provider,
      verified.providerRef,
    )
    const kind =
      verified.kind === 'subscription' || sku.paymentKind === 'subscription'
        ? 'subscription'
        : 'one_time'
    if (kind === 'subscription' && saved) {
      await ledger.saveSubscription({
        id: newLedgerId(),
        purchaseId: saved.id,
        email,
        userId: null,
        sku: sku.sku,
        status: 'active',
      })
    }
    return saved?.id ?? purchaseId
  }

  function payloads(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [value]
  }

  return {
    // @action verify
    async verifyIap({ channel, sku, email, userJwt, storePayload }) {
      void IAP_USECASE
      if (channel !== 'ios' && channel !== 'android') {
        throw new IapValidationError('channel must be ios or android')
      }
      let trimmed = typeof email === 'string' ? email.trim() : ''
      if (!trimmed && userJwt) {
        trimmed = verifyShopperJwt(userJwt, jwtSecret).email
      }
      if (!trimmed) {
        throw new IapValidationError('email or Authorization bearer is required')
      }
      const verified = store.verify(storePayload, channel)
      return { purchaseId: await persistVerified(verified, trimmed, sku) }
    },

    // @action restore
    async restoreIap({ channel, userJwt, storePayload }) {
      void IAP_USECASE
      if (!userJwt) {
        throw new IapUnauthorizedError()
      }
      const { email } = verifyShopperJwt(userJwt, jwtSecret)
      if (channel !== 'ios' && channel !== 'android') {
        throw new IapValidationError('channel must be ios or android')
      }
      for (const payload of payloads(storePayload)) {
        const verified = store.verify(payload, channel)
        await persistVerified(verified, email, verified.sku)
      }
      return entitlements.getEntitlements(userJwt)
    },

    // @action applyNotification
    async applyIapNotification(payload, expectedProvider) {
      void IAP_USECASE
      const note = store.parseNotification(payload, expectedProvider)
      const purchase = await ledger.getPurchaseByProviderRef(
        note.provider,
        note.providerRef,
      )
      if (!purchase) {
        throw new IapValidationError('Unknown IAP provider_ref')
      }
      const nextStatus =
        note.status === 'refunded' ? 'refunded' : note.status
      await ledger.savePurchase({ ...purchase, status: nextStatus })
      if (purchase.kind === 'subscription') {
        await ledger.updateSubscriptionStatus(purchase.id, note.status)
      }
      const secret = `${note.provider}:${note.providerRef}`
      await entitlements.revokeBySecret(secret)
    },
  }
}

export function asIapChannel(value: unknown): IapChannel | null {
  return value === 'ios' || value === 'android' ? value : null
}

