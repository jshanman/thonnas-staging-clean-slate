import { createHmac } from 'crypto'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { CatalogProductRecord } from './catalog.types'
import { createCatalogSkuLookup, createCartFacade, memoryCartStore } from './cart.service'
import { createCheckoutFacade, memoryOrderStore } from './checkout.service'
import { applyStripeFixture } from './checkout.webhook'
import { memoryLedgerStore } from './entitlement.ledger'
import { createEntitlementFacade } from './entitlement.service'
import { registerTmEcommerceGuestClaim } from './guest-claim'
import type { PaymentProviderPort } from './payment.port'

const SECRET = 'test-jwt-secret'

const starter: CatalogProductRecord = {
  id: 'prod_starter',
  name: 'Starter',
  productType: 'digital',
  currency: 'usd',
  channels: ['web'],
  skus: [
    {
      sku: 'TM-STARTER',
      paymentKind: 'one_time',
      currency: 'usd',
      channelPrices: { web: 999 },
      storeIds: { web: { stripePriceId: 'price_web' } },
      permissionIds: ['tm.starter'],
    },
  ],
}

function mint(sub: string, email: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString(
    'base64url',
  )
  const payload = Buffer.from(JSON.stringify({ sub, email })).toString('base64url')
  const sig = createHmac('sha256', SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url')
  return `${header}.${payload}.${sig}`
}

function payment(): PaymentProviderPort {
  return {
    async startOneTime() {
      return { clientSecret: 'cs_test_abc' }
    },
    async startSubscription() {
      return { clientSecret: 'cs_test_sub', subscriptionId: 'sub_test_1' }
    },
  }
}

describe('commerce events', () => {
  it('publishes granted only when checkout has userId', async () => {
    const published: string[] = []
    const cartStore = memoryCartStore()
    const orderStore = memoryOrderStore()
    const ledger = memoryLedgerStore()
    const lookup = createCatalogSkuLookup({
      async list() {
        return [starter]
      },
      async get(id) {
        return starter.id === id ? starter : null
      },
    })
    const cartApi = createCartFacade(cartStore, lookup)
    const checkout = createCheckoutFacade({
      cartStore,
      orderStore,
      payment: payment(),
      skuLookup: lookup,
      ledger,
      events: {
        async publish(envelope) {
          published.push(envelope.eventType)
        },
      },
    })
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    const guest = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'guest@example.com',
    })
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: guest.confirmationSecret,
    })
    assert.deepEqual(published, [])

    const cart2 = await cartApi.createCart('web')
    await cartApi.addLine(cart2.id, 'TM-STARTER', 1)
    const loggedIn = await checkout.checkoutOneTime({
      cartId: cart2.id,
      email: 'user@example.com',
      userId: 'user-1',
    })
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: loggedIn.confirmationSecret,
    })
    assert.deepEqual(published, ['commerce.entitlement.granted'])
  })

  it('guest then register claims ledger and publishes granted', async () => {
    const published: string[] = []
    const grantedPayloads: Array<Record<string, unknown>> = []
    const cartStore = memoryCartStore()
    const orderStore = memoryOrderStore()
    const ledger = memoryLedgerStore()
    const lookup = createCatalogSkuLookup({
      async list() {
        return [starter]
      },
      async get(id) {
        return starter.id === id ? starter : null
      },
    })
    const cartApi = createCartFacade(cartStore, lookup)
    const checkout = createCheckoutFacade({
      cartStore,
      orderStore,
      payment: payment(),
      skuLookup: lookup,
      ledger,
    })
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    const guest = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'Guest@Example.com',
    })
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: guest.confirmationSecret,
    })
    const handlers = new Map<string, Array<(e: { payload: unknown }) => Promise<void>>>()
    registerTmEcommerceGuestClaim({
      consumer: {
        register(eventType, handler) {
          const list = handlers.get(eventType) ?? []
          list.push(handler as (e: { payload: unknown }) => Promise<void>)
          handlers.set(eventType, list)
        },
      },
      ledger,
      skuLookup: lookup,
      events: {
        async publish(envelope) {
          published.push(envelope.eventType)
          grantedPayloads.push(envelope.payload as Record<string, unknown>)
        },
      },
    })
    const list = handlers.get('user.registered') ?? []
    await list[0]({
      payload: { userId: 'user-9', email: 'guest@example.com', firstName: 'Feat001' },
    })
    await list[0]({
      payload: { userId: 'user-9', email: 'guest@example.com', firstName: 'Feat001' },
    })
    const entitlements = createEntitlementFacade({
      ledger,
      skuLookup: lookup,
      jwtSecret: SECRET,
    })
    const result = await entitlements.getEntitlements(mint('user-9', 'guest@example.com'))
    assert.deepEqual(result.permissionIds, ['tm.starter'])
    assert.deepEqual(published, ['commerce.entitlement.granted'])
    assert.equal(grantedPayloads[0]?.firstName, 'Feat001')
  })
})


