import { randomUUID } from 'crypto'
import { skusForChannel, visibleOnChannel } from './catalog.mapper'
import type {
  CatalogSkuRecord,
  CatalogStore,
  CommerceChannel,
  CommerceSku,
} from './catalog.types'
import { CartConflictError, CartNotFoundError, CartValidationError } from './cart.errors'
import type { CartStore, CommerceCart } from './cart.types'
import { cartKey, getSharedRedisKv, type RedisKv } from './redis-kv'

/** @usecase Cart@1.0.0 [8f3c2a1e-4b67-4d90-9c1a-2e5f6a7b8c9d] */
export const CART_USECASE = {
  name: 'Cart',
  version: '1.0.0',
  uuid: '8f3c2a1e-4b67-4d90-9c1a-2e5f6a7b8c9d',
} as const

export type SkuLookup = {
  findSku(sku: string, channel: CommerceChannel): Promise<CommerceSku | null>
  findSkuRecord(sku: string): Promise<CatalogSkuRecord | null>
}

export type CartFacade = {
  createCart(channel: CommerceChannel): Promise<CommerceCart>
  getCart(id: string): Promise<CommerceCart>
  addLine(cartId: string, sku: string, quantity: number): Promise<CommerceCart>
  removeLine(cartId: string, lineId: string): Promise<CommerceCart>
}

/**
 * Process-wide cart store. Redis when THONNAS_CACHE_* / REDIS_URL is set so
 * managed-host replicas share guest carts; memory otherwise (compose / unit tests).
 * Cart HTTP and checkout MUST use getSharedCartStore(); do not create a new store per request.
 */
let processCartStore: CartStore | null = null

export function getSharedCartStore(): CartStore {
  if (!processCartStore) {
    const redis = getSharedRedisKv()
    processCartStore = redis ? redisCartStore(redis) : memoryCartStore()
  }
  return processCartStore
}

export function redisCartStore(redis: RedisKv): CartStore {
  return {
    async create(cart) {
      const cloned = cloneCart(cart)
      await redis.set(cartKey(cart.id), JSON.stringify(cloned))
      return cloneCart(cloned)
    },
    async get(id) {
      const raw = await redis.get(cartKey(id))
      if (!raw) return null
      return cloneCart(JSON.parse(raw) as CommerceCart)
    },
    async save(cart) {
      const cloned = cloneCart(cart)
      await redis.set(cartKey(cart.id), JSON.stringify(cloned))
      return cloneCart(cloned)
    },
  }
}

export function memoryCartStore(): CartStore {
  const carts = new Map<string, CommerceCart>()
  return {
    async create(cart) {
      carts.set(cart.id, cloneCart(cart))
      return cloneCart(cart)
    },
    async get(id) {
      const cart = carts.get(id)
      return cart ? cloneCart(cart) : null
    },
    async save(cart) {
      carts.set(cart.id, cloneCart(cart))
      return cloneCart(cart)
    },
  }
}

function cloneCart(cart: CommerceCart): CommerceCart {
  return {
    ...cart,
    lines: cart.lines.map((line) => ({ ...line })),
  }
}

function retotal(cart: CommerceCart): CommerceCart {
  const totalMinor = cart.lines.reduce(
    (sum, line) => sum + line.unitPriceMinor * line.quantity,
    0,
  )
  return {
    ...cart,
    totalMinor,
    paymentKind: cart.lines[0]?.quantity
      ? cart.paymentKind
      : cart.lines.length
        ? cart.paymentKind
        : null,
  }
}

export function createCatalogSkuLookup(store: CatalogStore): SkuLookup {
  return {
    async findSku(sku, channel) {
      const records = await store.list()
      for (const record of records) {
        if (!visibleOnChannel(record, channel)) {
          continue
        }
        const found = skusForChannel(record, channel).find((row) => row.sku === sku)
        if (found) {
          return found
        }
      }
      return null
    },
    async findSkuRecord(sku) {
      const records = await store.list()
      for (const record of records) {
        const found = record.skus.find((row) => row.sku === sku)
        if (found) {
          return found
        }
      }
      return null
    },
  }
}

/**
 * @usecase Cart@1.0.0 [8f3c2a1e-4b67-4d90-9c1a-2e5f6a7b8c9d]
 * @intent Guest cart-id CRUD with one payment kind and channel prices.
 */
export function createCartFacade(store: CartStore, lookup: SkuLookup): CartFacade {
  return {
    // @usecase Cart@1.0.0 [8f3c2a1e-4b67-4d90-9c1a-2e5f6a7b8c9d]
    // @action createCart
    async createCart(channel) {
      if (channel !== 'web' && channel !== 'ios' && channel !== 'android') {
        throw new CartValidationError(
          'channel is required and must be web, ios, or android',
        )
      }
      const cart: CommerceCart = {
        id: randomUUID(),
        channel,
        paymentKind: null,
        lines: [],
        totalMinor: 0,
        currency: 'usd',
      }
      return store.create(cart)
    },

    // @action getCart
    async getCart(id) {
      const cart = await store.get(id)
      if (!cart) {
        throw new CartNotFoundError()
      }
      return cart
    },

    // @action addLine
    async addLine(cartId, sku, quantity) {
      const qty = Math.floor(Number(quantity))
      if (!Number.isFinite(qty) || qty < 1) {
        throw new CartValidationError('quantity must be a positive integer')
      }
      if (typeof sku !== 'string' || !sku.trim()) {
        throw new CartValidationError('sku is required')
      }
      const cart = await store.get(cartId)
      if (!cart) {
        throw new CartNotFoundError()
      }
      const catalogSku = await lookup.findSku(sku.trim(), cart.channel)
      if (!catalogSku) {
        throw new CartValidationError('SKU is not sold on this cart channel')
      }
      if (cart.paymentKind && cart.paymentKind !== catalogSku.paymentKind) {
        throw new CartConflictError()
      }
      const existing = cart.lines.find((line) => line.sku === catalogSku.sku)
      if (existing) {
        existing.quantity += qty
      } else {
        cart.lines.push({
          id: randomUUID(),
          sku: catalogSku.sku,
          quantity: qty,
          unitPriceMinor: catalogSku.priceMinor,
        })
      }
      cart.paymentKind = catalogSku.paymentKind
      cart.currency = catalogSku.currency
      return store.save(retotal(cart))
    },

    // @action removeLine
    async removeLine(cartId, lineId) {
      const cart = await store.get(cartId)
      if (!cart) {
        throw new CartNotFoundError()
      }
      const next = cart.lines.filter((line) => line.id !== lineId)
      if (next.length === cart.lines.length) {
        throw new CartNotFoundError('Line not found')
      }
      cart.lines = next
      if (!cart.lines.length) {
        cart.paymentKind = null
        cart.totalMinor = 0
      }
      return store.save(retotal(cart))
    },
  }
}


