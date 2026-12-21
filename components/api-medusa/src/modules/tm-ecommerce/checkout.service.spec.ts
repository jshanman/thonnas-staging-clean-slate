import type { CatalogProductRecord } from './catalog.types'
import { CartValidationError } from './cart.errors'
import {
  createCartFacade,
  createCatalogSkuLookup,
  memoryCartStore,
} from './cart.service'
import {
  CheckoutConflictError,
  CheckoutUnauthorizedError,
  CheckoutValidationError,
} from './checkout.errors'
import { createCheckoutFacade, memoryOrderStore, redisOrderStore } from './checkout.service'
import { memoryRedisKv } from './redis-kv'
import { applyStripeFixture } from './checkout.webhook'
import { memoryLedgerStore } from './entitlement.ledger'
import { createEntitlementFacade } from './entitlement.service'
import type { PaymentProviderPort } from './payment.port'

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
    },
  ],
}

function harness() {
  const startOneTime = jest.fn().mockResolvedValue({ clientSecret: 'cs_test_abc' })
  const startSubscription = jest.fn().mockResolvedValue({
    clientSecret: 'cs_test_sub',
    subscriptionId: 'sub_test_1',
  })
  const payment: PaymentProviderPort = {
    startOneTime,
    startSubscription,
  }
  const cartStore = memoryCartStore()
  const orderStore = memoryOrderStore()
  const lookup = createCatalogSkuLookup({
    async list() {
      return [starter, monthly]
    },
    async get(id) {
      return [starter, monthly].find((row) => row.id === id) ?? null
    },
  })
  const cartApi = createCartFacade(cartStore, lookup)
  const checkout = createCheckoutFacade({
    cartStore,
    orderStore,
    payment,
    skuLookup: lookup,
  })
  return { cartApi, checkout, startOneTime, startSubscription }
}

describe('checkout.service', () => {
  it('rejects invalid email before starting payment', async () => {
    const { cartApi, checkout, startOneTime } = harness()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    await expect(
      checkout.checkoutOneTime({ cartId: cart.id, email: 'not-an-email' }),
    ).rejects.toBeInstanceOf(CheckoutValidationError)
    expect(startOneTime).not.toHaveBeenCalled()
  })

  it('rejects an empty cart', async () => {
    const { cartApi, checkout, startOneTime } = harness()
    const cart = await cartApi.createCart('web')
    await expect(
      checkout.checkoutOneTime({ cartId: cart.id, email: 'ok@example.com' }),
    ).rejects.toBeInstanceOf(CartValidationError)
    expect(startOneTime).not.toHaveBeenCalled()
  })

  it('rejects a subscription-only cart', async () => {
    const { cartApi, checkout, startOneTime } = harness()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-PRO', 1)
    await expect(
      checkout.checkoutOneTime({ cartId: cart.id, email: 'ok@example.com' }),
    ).rejects.toBeInstanceOf(CheckoutValidationError)
    expect(startOneTime).not.toHaveBeenCalled()
  })

  it('replays one-time checkout as 409 without a second payment', async () => {
    const { cartApi, checkout, startOneTime } = harness()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'ot@example.com',
    })
    await expect(
      checkout.checkoutOneTime({
        cartId: cart.id,
        email: 'ot@example.com',
      }),
    ).rejects.toBeInstanceOf(CheckoutConflictError)
    expect(startOneTime).toHaveBeenCalledTimes(1)
  })

  it('succeeded fixture marks the order paid; failed fixture does not', async () => {
    const { cartApi, checkout } = harness()
    const paidCart = await cartApi.createCart('web')
    await cartApi.addLine(paidCart.id, 'TM-STARTER', 1)
    const paid = await checkout.checkoutOneTime({
      cartId: paidCart.id,
      email: 'paid@example.com',
    })
    expect(paid.confirmationSecret).not.toBe('paid@example.com')
    expect(paid.confirmationSecret).not.toBe(paidCart.id)
    expect(paid.clientSecret).toBe('cs_test_abc')
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: paid.confirmationSecret,
    })
    const status = await checkout.getGuestStatus(
      'paid@example.com',
      paid.confirmationSecret,
    )
    expect(status.orders[0].status).toBe('paid')
    expect(status.orders[0].lines[0].sku).toBe('TM-STARTER')
    expect(status.subscriptions).toEqual([])

    const failCart = await cartApi.createCart('web')
    await cartApi.addLine(failCart.id, 'TM-STARTER', 1)
    const failed = await checkout.checkoutOneTime({
      cartId: failCart.id,
      email: 'fail@example.com',
    })
    await applyStripeFixture(checkout, {
      type: 'payment_intent.payment_failed',
      confirmationSecret: failed.confirmationSecret,
    })
    const failStatus = await checkout.getGuestStatus(
      'fail@example.com',
      failed.confirmationSecret,
    )
    expect(failStatus.orders[0].status).not.toBe('paid')
  })

  it('wrong secret cannot list orders', async () => {
    const { cartApi, checkout } = harness()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    const out = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'guest@example.com',
    })
    await expect(
      checkout.getGuestStatus('guest@example.com', 'wrong-secret'),
    ).rejects.toBeInstanceOf(CheckoutUnauthorizedError)
    await expect(
      checkout.getGuestStatus('other@example.com', out.confirmationSecret),
    ).rejects.toBeInstanceOf(CheckoutUnauthorizedError)
  })

  it('trims guest status email before compare', async () => {
    const { cartApi, checkout } = harness()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    const out = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: ' trim@example.com ',
    })
    const status = await checkout.getGuestStatus(
      '  trim@example.com  ',
      out.confirmationSecret,
    )
    expect(status.orders[0].email).toBe('trim@example.com')
  })

  it('rejects invalid subscription email before starting payment', async () => {
    const { cartApi, checkout, startSubscription } = harness()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-PRO', 1)
    await expect(
      checkout.checkoutSubscription({ cartId: cart.id, email: 'not-an-email' }),
    ).rejects.toBeInstanceOf(CheckoutValidationError)
    expect(startSubscription).not.toHaveBeenCalled()
  })

  it('rejects a one-time cart for subscription checkout', async () => {
    const { cartApi, checkout, startSubscription } = harness()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    await expect(
      checkout.checkoutSubscription({
        cartId: cart.id,
        email: 'sub@example.com',
      }),
    ).rejects.toBeInstanceOf(CheckoutValidationError)
    expect(startSubscription).not.toHaveBeenCalled()
  })

  it('replays subscription checkout as 409 without a second payment', async () => {
    const { cartApi, checkout, startSubscription } = harness()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-PRO', 1)
    await checkout.checkoutSubscription({
      cartId: cart.id,
      email: 'sub@example.com',
    })
    await expect(
      checkout.checkoutSubscription({
        cartId: cart.id,
        email: 'sub@example.com',
      }),
    ).rejects.toBeInstanceOf(CheckoutConflictError)
    expect(startSubscription).toHaveBeenCalledTimes(1)
    expect(startSubscription).toHaveBeenCalledWith({
      email: 'sub@example.com',
      stripePriceId: 'price_pro_web',
    })
  })

  it('failed first-charge fixture does not activate; paid then past_due expired canceled', async () => {
    const { cartApi, checkout } = harness()
    const failCart = await cartApi.createCart('web')
    await cartApi.addLine(failCart.id, 'TM-PRO', 1)
    const failed = await checkout.checkoutSubscription({
      cartId: failCart.id,
      email: 'fail@example.com',
    })
    await applyStripeFixture(checkout, {
      type: 'invoice.payment_failed',
      confirmationSecret: failed.confirmationSecret,
    })
    const failStatus = await checkout.getGuestStatus(
      'fail@example.com',
      failed.confirmationSecret,
    )
    expect(failStatus.subscriptions[0].status).not.toBe('active')

    const lifeCart = await cartApi.createCart('web')
    await cartApi.addLine(lifeCart.id, 'TM-PRO', 1)
    const life = await checkout.checkoutSubscription({
      cartId: lifeCart.id,
      email: 'life@example.com',
    })
    expect(life.subscriptionId).toBe('sub_test_1')
    await applyStripeFixture(checkout, {
      type: 'invoice.paid',
      confirmationSecret: life.confirmationSecret,
    })
    expect(
      (
        await checkout.getGuestStatus(
          'life@example.com',
          life.confirmationSecret,
        )
      ).subscriptions[0],
    ).toMatchObject({ sku: 'TM-PRO', status: 'active' })
    await applyStripeFixture(checkout, {
      type: 'customer.subscription.updated',
      confirmationSecret: life.confirmationSecret,
      status: 'past_due',
    })
    expect(
      (
        await checkout.getGuestStatus(
          'life@example.com',
          life.confirmationSecret,
        )
      ).subscriptions[0].status,
    ).toBe('past_due')
    await applyStripeFixture(checkout, {
      type: 'customer.subscription.updated',
      confirmationSecret: life.confirmationSecret,
      status: 'expired',
    })
    expect(
      (
        await checkout.getGuestStatus(
          'life@example.com',
          life.confirmationSecret,
        )
      ).subscriptions[0].status,
    ).toBe('expired')
    await applyStripeFixture(checkout, {
      type: 'customer.subscription.deleted',
      confirmationSecret: life.confirmationSecret,
    })
    expect(
      (
        await checkout.getGuestStatus(
          '  life@example.com  ',
          life.confirmationSecret,
        )
      ).subscriptions[0].status,
    ).toBe('canceled')
  })
})

describe('applyWebhook ledger fallback (L-32)', () => {
  it('revokes when the memory order row is missing', async () => {
    const { createHmac } = await import('crypto')
    const SECRET = 'test-jwt-secret'
    const header = Buffer.from(
      JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
    ).toString('base64url')
    const payload = Buffer.from(
      JSON.stringify({ sub: 'user-fb', email: 'fb@example.com' }),
    ).toString('base64url')
    const tok = `${header}.${payload}.${createHmac('sha256', SECRET)
      .update(`${header}.${payload}`)
      .digest('base64url')}`
    const starterWithUnlock = {
      ...starter,
      skus: starter.skus.map((sku) => ({
        ...sku,
        permissionIds: ['tm.starter'],
      })),
    }
    const cartStore = memoryCartStore()
    const orderStore = memoryOrderStore()
    const ledger = memoryLedgerStore()
    const lookup = createCatalogSkuLookup({
      async list() {
        return [starterWithUnlock]
      },
      async get(id) {
        return id === starterWithUnlock.id ? starterWithUnlock : null
      },
    })
    const entitlements = createEntitlementFacade({
      ledger,
      skuLookup: lookup,
      jwtSecret: SECRET,
    })
    const payment: PaymentProviderPort = {
      startOneTime: jest.fn().mockResolvedValue({ clientSecret: 'cs_fb' }),
      startSubscription: jest.fn().mockResolvedValue({
        clientSecret: 'cs_sub',
        subscriptionId: 'sub_fb',
      }),
    }
    const checkout = createCheckoutFacade({
      cartStore,
      orderStore,
      payment,
      skuLookup: lookup,
      ledger,
      entitlements,
    })
    const cartApi = createCartFacade(cartStore, lookup)
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    const out = await checkout.checkoutOneTime({
      cartId: cart.id,
      email: 'fb@example.com',
    })
    await applyStripeFixture(checkout, {
      type: 'payment_intent.succeeded',
      confirmationSecret: out.confirmationSecret,
    })
    expect(
      (await entitlements.getEntitlements(tok)).permissionIds,
    ).toContain('tm.starter')
    const emptyOrders = memoryOrderStore()
    const afterRebuild = createCheckoutFacade({
      cartStore,
      orderStore: emptyOrders,
      payment,
      skuLookup: lookup,
      ledger,
      entitlements,
    })
    await applyStripeFixture(afterRebuild, {
      type: 'charge.refunded',
      confirmationSecret: out.confirmationSecret,
    })
    expect(
      (await entitlements.getEntitlements(tok)).permissionIds,
    ).not.toContain('tm.starter')
  })

  it('two redis order stores share checkout by secret and cart id', async () => {
    const kv = memoryRedisKv()
    const writer = redisOrderStore(kv)
    const reader = redisOrderStore(kv)
    await writer.save({
      confirmationSecret: 'sec-1',
      email: 'a@example.com',
      cartId: 'cart-1',
      channel: 'web',
      clientSecret: 'cs',
      order: {
        id: 'ord-1',
        email: 'a@example.com',
        status: 'pending',
        lines: [{ sku: 'TM-STARTER', quantity: 1, unitPriceMinor: 999 }],
        createdAt: '2026-09-13T00:00:00.000Z',
      },
    })
    const bySecret = await reader.getBySecret('sec-1')
    const byCart = await reader.getByCartId('cart-1')
    expect(bySecret?.order.id).toBe('ord-1')
    expect(byCart?.confirmationSecret).toBe('sec-1')
  })
})


