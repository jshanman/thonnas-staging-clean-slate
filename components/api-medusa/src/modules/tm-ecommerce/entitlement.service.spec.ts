import { createHmac } from 'crypto'
import type { CatalogProductRecord } from './catalog.types'
import { createCatalogSkuLookup, createCartFacade, memoryCartStore } from './cart.service'
import { createCheckoutFacade, memoryOrderStore } from './checkout.service'
import { applyStripeFixture } from './checkout.webhook'
import { EntitlementUnauthorizedError } from './entitlement.errors'
import { memoryLedgerStore } from './entitlement.ledger'
import { createEntitlementFacade } from './entitlement.service'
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

const monthly: CatalogProductRecord = {
  id: 'prod_pro',
  name: 'Pro',
  productType: 'digital',
  currency: 'usd',
  channels: ['web'],
  skus: [
    {
      sku: 'TM-PRO',
      paymentKind: 'subscription',
      interval: 'month',
      currency: 'usd',
      channelPrices: { web: 1499 },
      storeIds: { web: { stripePriceId: 'price_pro_web' } },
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
  const payment: PaymentProviderPort = {
    startOneTime: jest.fn().mockResolvedValue({ clientSecret: 'cs_test_abc' }),
    startSubscription: jest.fn().mockResolvedValue({
      clientSecret: 'cs_test_sub',
      subscriptionId: 'sub_test_1',
    }),
  }
  const cartStore = memoryCartStore()
  const orderStore = memoryOrderStore()
  const ledger = memoryLedgerStore()
  const lookup = createCatalogSkuLookup({
    async list() {
      return [starter, monthly]
    },
    async get(id) {
      return [starter, monthly].find((row) => row.id === id) ?? null
    },
  })
  const entitlements = createEntitlementFacade({
    ledger,
    skuLookup: lookup,
    jwtSecret: SECRET,
  })
  const cartApi = createCartFacade(cartStore, lookup)
  const checkout = createCheckoutFacade({
    cartStore,
    orderStore,
    payment,
    skuLookup: lookup,
    ledger,
    entitlements,
  })
  return { cartApi, checkout, entitlements, payment }
}

async function paidOneTime(email = 'claim@example.com') {
  const { cartApi, checkout, entitlements } = harness()
  const cart = await cartApi.createCart('web')
  await cartApi.addLine(cart.id, 'TM-STARTER', 1)
  const out = await checkout.checkoutOneTime({ cartId: cart.id, email })
  await applyStripeFixture(checkout, {
    type: 'payment_intent.succeeded',
    confirmationSecret: out.confirmationSecret,
  })
  return { entitlements, confirmationSecret: out.confirmationSecret, checkout }
}

describe('entitlement.service', () => {
  it('grants seed permissionIds after a paid one-time claim', async () => {
    const { entitlements } = await paidOneTime()
    const first = await entitlements.getEntitlements(
      mint('user-claim', 'claim@example.com'),
    )
    expect(first.permissionIds).toContain('tm.starter')
    expect(first.userId).toBe('user-claim')
  })

  it('does not duplicate entitlements on a second claim', async () => {
    const { entitlements } = await paidOneTime()
    const token = mint('user-claim', 'claim@example.com')
    const first = await entitlements.getEntitlements(token)
    const second = await entitlements.getEntitlements(token)
    expect(second.permissionIds).toEqual(first.permissionIds)
  })

  it('grants nothing after a failed first charge', async () => {
    const { cartApi, checkout, entitlements } = harness()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    const out = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'fail@example.com',
    })
    await applyStripeFixture(checkout, {
      type: 'payment_intent.payment_failed',
      confirmationSecret: out.confirmationSecret,
    })
    const body = await entitlements.getEntitlements(
      mint('user-fail', 'fail@example.com'),
    )
    expect(body.permissionIds).not.toContain('tm.starter')
  })

  it('revokes on past_due, expired, canceled, and refund', async () => {
    const { cartApi, checkout, entitlements } = harness()
    const token = mint('user-rev', 'rev@example.com')

    const subCart = await cartApi.createCart('web')
    await cartApi.addLine(subCart.id, 'TM-PRO', 1)
    const subOut = await checkout.checkoutSubscription({
      cartId: subCart.id,
      email: 'rev@example.com',
    })
    await applyStripeFixture(checkout, {
      type: 'invoice.paid',
      confirmationSecret: subOut.confirmationSecret,
    })
    expect(
      (await entitlements.getEntitlements(token)).permissionIds,
    ).toContain('tm.pro')

    await applyStripeFixture(checkout, {
      type: 'customer.subscription.updated',
      confirmationSecret: subOut.confirmationSecret,
      status: 'past_due',
    })
    expect(
      (await entitlements.getEntitlements(token)).permissionIds,
    ).not.toContain('tm.pro')

    const expCart = await cartApi.createCart('web')
    await cartApi.addLine(expCart.id, 'TM-PRO', 1)
    const expOut = await checkout.checkoutSubscription({
      cartId: expCart.id,
      email: 'rev@example.com',
    })
    await applyStripeFixture(checkout, {
      type: 'invoice.paid',
      confirmationSecret: expOut.confirmationSecret,
    })
    await entitlements.getEntitlements(token)
    await applyStripeFixture(checkout, {
      type: 'customer.subscription.updated',
      confirmationSecret: expOut.confirmationSecret,
      status: 'expired',
    })
    expect(
      (await entitlements.getEntitlements(token)).permissionIds,
    ).not.toContain('tm.pro')

    const canCart = await cartApi.createCart('web')
    await cartApi.addLine(canCart.id, 'TM-PRO', 1)
    const canOut = await checkout.checkoutSubscription({
      cartId: canCart.id,
      email: 'rev@example.com',
    })
    await applyStripeFixture(checkout, {
      type: 'invoice.paid',
      confirmationSecret: canOut.confirmationSecret,
    })
    await entitlements.getEntitlements(token)
    await applyStripeFixture(checkout, {
      type: 'customer.subscription.deleted',
      confirmationSecret: canOut.confirmationSecret,
    })
    expect(
      (await entitlements.getEntitlements(token)).permissionIds,
    ).not.toContain('tm.pro')

    const { entitlements: otEnt, confirmationSecret, checkout: otCheckout } =
      await paidOneTime('ref@example.com')
    const refTok = mint('user-ref', 'ref@example.com')
    expect(
      (await otEnt.getEntitlements(refTok)).permissionIds,
    ).toContain('tm.starter')
    await applyStripeFixture(otCheckout, {
      type: 'charge.refunded',
      confirmationSecret,
    })
    expect(
      (await otEnt.getEntitlements(refTok)).permissionIds,
    ).not.toContain('tm.starter')
  })

  it('rejects a wrong JWT with 401', async () => {
    const { entitlements } = await paidOneTime()
    await expect(entitlements.getEntitlements('not-a-jwt')).rejects.toBeInstanceOf(
      EntitlementUnauthorizedError,
    )
  })

  it('does not leak the first user permissionIds to another sub', async () => {
    const { entitlements } = await paidOneTime()
    await entitlements.getEntitlements(mint('user-claim', 'claim@example.com'))
    const body = await entitlements.getEntitlements(
      mint('user-other', 'other@example.com'),
    )
    expect(body.permissionIds).not.toContain('tm.starter')
    expect(body.userId).toBe('user-other')
  })
})

