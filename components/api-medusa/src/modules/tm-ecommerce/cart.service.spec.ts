import { createCatalogFacade, memoryCatalogStore } from './catalog.service'
import type { CatalogProductRecord } from './catalog.types'
import { CartConflictError, CartNotFoundError } from './cart.errors'
import {
  createCartFacade,
  createCatalogSkuLookup,
  memoryCartStore,
  redisCartStore,
} from './cart.service'
import { memoryRedisKv } from './redis-kv'

const starter: CatalogProductRecord = {
  id: 'prod_starter',
  name: 'Starter Pack',
  productType: 'digital',
  currency: 'usd',
  channels: ['web', 'ios'],
  skus: [
    {
      sku: 'TM-STARTER',
      paymentKind: 'one_time',
      currency: 'usd',
      channelPrices: { web: 999, ios: 1099 },
      storeIds: {},
    },
  ],
}

const monthly: CatalogProductRecord = {
  id: 'prod_pro',
  name: 'Pro Monthly',
  productType: 'digital',
  currency: 'usd',
  channels: ['web'],
  skus: [
    {
      sku: 'TM-PRO-MONTHLY',
      paymentKind: 'subscription',
      currency: 'usd',
      channelPrices: { web: 1499 },
      storeIds: {},
    },
  ],
}

function facade() {
  const catalog = memoryCatalogStore([starter, monthly])
  return createCartFacade(memoryCartStore(), createCatalogSkuLookup(catalog))
}

describe('cart.service', () => {
  it('adds a line and increments quantity', async () => {
    const cartApi = facade()
    const cart = await cartApi.createCart('web')
    const once = await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    expect(once.lines).toHaveLength(1)
    expect(once.totalMinor).toBe(999)
    const twice = await cartApi.addLine(cart.id, 'TM-STARTER', 2)
    expect(twice.lines).toHaveLength(1)
    expect(twice.lines[0].quantity).toBe(3)
    expect(twice.totalMinor).toBe(2997)
  })

  it('rejects mixed payment kinds with 409', async () => {
    const cartApi = facade()
    const cart = await cartApi.createCart('web')
    await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    await expect(cartApi.addLine(cart.id, 'TM-PRO-MONTHLY', 1)).rejects.toBeInstanceOf(
      CartConflictError,
    )
  })

  it('remove last line leaves an empty cart', async () => {
    const cartApi = facade()
    const cart = await cartApi.createCart('web')
    const withLine = await cartApi.addLine(cart.id, 'TM-STARTER', 1)
    const empty = await cartApi.removeLine(cart.id, withLine.lines[0].id)
    expect(empty.lines).toEqual([])
    expect(empty.totalMinor).toBe(0)
    expect(empty.paymentKind).toBeNull()
  })

  it('unknown cart is 404', async () => {
    const cartApi = facade()
    await expect(cartApi.getCart('missing')).rejects.toBeInstanceOf(CartNotFoundError)
  })

  it('add uses the cart channel price not another channel', async () => {
    const cartApi = facade()
    const web = await cartApi.createCart('web')
    const webCart = await cartApi.addLine(web.id, 'TM-STARTER', 1)
    expect(webCart.lines[0].unitPriceMinor).toBe(999)
    const ios = await cartApi.createCart('ios')
    const iosCart = await cartApi.addLine(ios.id, 'TM-STARTER', 1)
    expect(iosCart.lines[0].unitPriceMinor).toBe(1099)
  })

  it('same id is fetchable after create', async () => {
    const cartApi = facade()
    const created = await cartApi.createCart('web')
    const fetched = await cartApi.getCart(created.id)
    expect(fetched.id).toBe(created.id)
    expect(createCatalogFacade).toBeDefined()
  })

  it('two redis-backed facades share the same cart', async () => {
    const kv = memoryRedisKv()
    const catalog = memoryCatalogStore([starter, monthly])
    const lookup = createCatalogSkuLookup(catalog)
    const writer = createCartFacade(redisCartStore(kv), lookup)
    const reader = createCartFacade(redisCartStore(kv), lookup)
    const created = await writer.createCart('web')
    await writer.addLine(created.id, 'TM-STARTER', 1)
    const fromOther = await reader.getCart(created.id)
    expect(fromOther.lines).toHaveLength(1)
    expect(fromOther.totalMinor).toBe(999)
  })
})


