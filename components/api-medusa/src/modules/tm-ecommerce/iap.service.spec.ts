import { createHmac } from 'crypto'
import type { CatalogProductRecord } from './catalog.types'
import { createCatalogSkuLookup } from './cart.service'
import { EntitlementUnauthorizedError } from './entitlement.errors'
import { memoryLedgerStore } from './entitlement.ledger'
import { createEntitlementFacade } from './entitlement.service'
import { IapUnauthorizedError, IapUnverifiedError } from './iap.errors'
import { createIapFacade } from './iap.service'

const SECRET = 'test-jwt-secret'

const starter: CatalogProductRecord = {
  id: 'prod_starter',
  name: 'Starter Pack',
  productType: 'digital',
  currency: 'usd',
  channels: ['web', 'ios', 'android'],
  skus: [
    {
      sku: 'TM-STARTER',
      paymentKind: 'one_time',
      currency: 'usd',
      channelPrices: { web: 999, ios: 1099, android: 999 },
      storeIds: {
        ios: { appleProductId: 'ios.starter' },
        android: { googleProductId: 'android.starter' },
      },
      permissionIds: ['tm.starter'],
    },
  ],
}

const monthly: CatalogProductRecord = {
  id: 'prod_pro',
  name: 'Pro Monthly',
  productType: 'digital',
  currency: 'usd',
  channels: ['web', 'ios', 'android'],
  skus: [
    {
      sku: 'TM-PRO-MONTH',
      paymentKind: 'subscription',
      interval: 'month',
      currency: 'usd',
      channelPrices: { web: 1499, ios: 1599, android: 1499 },
      storeIds: {
        ios: { appleProductId: 'ios.pro.month' },
        android: { googleProductId: 'android.pro.month' },
      },
      permissionIds: ['tm.pro'],
    },
  ],
}

function mint(sub: string, email: string): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
  ).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ sub, email })).toString(
    'base64url',
  )
  const sig = createHmac('sha256', SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url')
  return `${header}.${payload}.${sig}`
}

function harness() {
  const ledger = memoryLedgerStore()
  const catalog = {
    async list() {
      return [starter, monthly]
    },
    async get(id: string) {
      return [starter, monthly].find((row) => row.id === id) ?? null
    },
  }
  const lookup = createCatalogSkuLookup(catalog)
  const entitlements = createEntitlementFacade({
    ledger,
    skuLookup: lookup,
    jwtSecret: SECRET,
  })
  const iap = createIapFacade({
    ledger,
    skuLookup: lookup,
    catalog,
    entitlements,
    jwtSecret: SECRET,
  })
  return { iap, entitlements, ledger }
}

describe('iap.service', () => {
  it('grants tm.starter after an ios Starter Pack verify + claim', async () => {
    const { iap, entitlements } = harness()
    const out = await iap.verifyIap({
      channel: 'ios',
      sku: 'TM-STARTER',
      email: 'iap@example.com',
      storePayload: {
        type: 'iap.verified',
        channel: 'ios',
        sku: 'TM-STARTER',
        providerRef: 'txn_starter_ios',
      },
    })
    expect(out.purchaseId).toBeTruthy()
    const body = await entitlements.getEntitlements(
      mint('user-iap', 'iap@example.com'),
    )
    expect(body.permissionIds).toContain('tm.starter')
  })

  it('grants nothing on iap.rejected', async () => {
    const { iap, entitlements } = harness()
    await expect(
      iap.verifyIap({
        channel: 'ios',
        sku: 'TM-STARTER',
        email: 'fail@example.com',
        storePayload: { type: 'iap.rejected' },
      }),
    ).rejects.toBeInstanceOf(IapUnverifiedError)
    const body = await entitlements.getEntitlements(
      mint('user-fail', 'fail@example.com'),
    )
    expect(body.permissionIds).not.toContain('tm.starter')
  })

  it('replays the same providerRef without a second purchase id', async () => {
    const { iap } = harness()
    const payload = {
      type: 'iap.verified',
      sku: 'TM-STARTER',
      providerRef: 'txn_dup',
    }
    const first = await iap.verifyIap({
      channel: 'ios',
      sku: 'TM-STARTER',
      email: 'dup@example.com',
      storePayload: payload,
    })
    const second = await iap.verifyIap({
      channel: 'ios',
      sku: 'TM-STARTER',
      email: 'dup@example.com',
      storePayload: payload,
    })
    expect(second.purchaseId).toBe(first.purchaseId)
  })

  it('restore is idempotent and requires a JWT', async () => {
    const { iap } = harness()
    await iap.verifyIap({
      channel: 'ios',
      sku: 'TM-STARTER',
      email: 'rest@example.com',
      storePayload: {
        type: 'iap.verified',
        sku: 'TM-STARTER',
        providerRef: 'txn_rest',
      },
    })
    const tok = mint('user-rest', 'rest@example.com')
    const payload = {
      type: 'iap.verified',
      sku: 'TM-STARTER',
      providerRef: 'txn_rest',
    }
    const a = await iap.restoreIap({
      channel: 'ios',
      userJwt: tok,
      storePayload: payload,
    })
    const b = await iap.restoreIap({
      channel: 'ios',
      userJwt: tok,
      storePayload: payload,
    })
    expect(a.permissionIds).toEqual(b.permissionIds)
    expect(a.permissionIds).toContain('tm.starter')
    await expect(
      iap.restoreIap({
        channel: 'ios',
        userJwt: '',
        storePayload: payload,
      }),
    ).rejects.toBeInstanceOf(IapUnauthorizedError)
    await expect(
      iap.restoreIap({
        channel: 'ios',
        userJwt: 'not-a-jwt',
        storePayload: payload,
      }),
    ).rejects.toBeInstanceOf(EntitlementUnauthorizedError)
  })

  it('does not grant after refunded or expired and restore does not re-grant', async () => {
    const { iap, entitlements } = harness()
    await iap.verifyIap({
      channel: 'ios',
      sku: 'TM-STARTER',
      email: 'rev@example.com',
      storePayload: {
        type: 'iap.verified',
        sku: 'TM-STARTER',
        providerRef: 'txn_rev',
      },
    })
    const tok = mint('user-rev', 'rev@example.com')
    expect(
      (await entitlements.getEntitlements(tok)).permissionIds,
    ).toContain('tm.starter')
    await iap.applyIapNotification(
      {
        type: 'iap.notification',
        provider: 'apple',
        providerRef: 'txn_rev',
        status: 'refunded',
      },
      'apple',
    )
    expect(
      (await entitlements.getEntitlements(tok)).permissionIds,
    ).not.toContain('tm.starter')
    const restored = await iap.restoreIap({
      channel: 'ios',
      userJwt: tok,
      storePayload: {
        type: 'iap.verified',
        sku: 'TM-STARTER',
        providerRef: 'txn_rev',
      },
    })
    expect(restored.permissionIds).not.toContain('tm.starter')

    await iap.verifyIap({
      channel: 'android',
      sku: 'TM-PRO-MONTH',
      email: 'exp@example.com',
      storePayload: {
        type: 'iap.verified',
        sku: 'TM-PRO-MONTH',
        providerRef: 'tok_pro',
        kind: 'subscription',
      },
    })
    const expTok = mint('user-exp', 'exp@example.com')
    expect(
      (await entitlements.getEntitlements(expTok)).permissionIds,
    ).toContain('tm.pro')
    await iap.applyIapNotification(
      {
        type: 'iap.notification',
        provider: 'google',
        providerRef: 'tok_pro',
        status: 'expired',
      },
      'google',
    )
    expect(
      (await entitlements.getEntitlements(expTok)).permissionIds,
    ).not.toContain('tm.pro')
    const expRestore = await iap.restoreIap({
      channel: 'android',
      userJwt: expTok,
      storePayload: {
        type: 'iap.verified',
        sku: 'TM-PRO-MONTH',
        providerRef: 'tok_pro',
        kind: 'subscription',
      },
    })
    expect(expRestore.permissionIds).not.toContain('tm.pro')
  })

  it('revokes via ledger provider_ref without a memory order row', async () => {
    const { iap, entitlements } = harness()
    await iap.verifyIap({
      channel: 'ios',
      sku: 'TM-STARTER',
      email: 'mem@example.com',
      storePayload: {
        type: 'iap.verified',
        sku: 'TM-STARTER',
        providerRef: 'txn_mem',
      },
    })
    const tok = mint('user-mem', 'mem@example.com')
    await entitlements.getEntitlements(tok)
    await iap.applyIapNotification(
      {
        type: 'iap.notification',
        provider: 'apple',
        providerRef: 'txn_mem',
        status: 'canceled',
      },
      'apple',
    )
    expect(
      (await entitlements.getEntitlements(tok)).permissionIds,
    ).not.toContain('tm.starter')
  })

  it('does not leak the first user permissionIds to another sub', async () => {
    const { iap, entitlements } = harness()
    await iap.verifyIap({
      channel: 'ios',
      sku: 'TM-STARTER',
      email: 'own@example.com',
      storePayload: {
        type: 'iap.verified',
        sku: 'TM-STARTER',
        providerRef: 'txn_own',
      },
    })
    await entitlements.getEntitlements(mint('user-own', 'own@example.com'))
    const other = await entitlements.getEntitlements(
      mint('user-other', 'other@example.com'),
    )
    expect(other.permissionIds).not.toContain('tm.starter')
    expect(other.userId).toBe('user-other')
  })
})

