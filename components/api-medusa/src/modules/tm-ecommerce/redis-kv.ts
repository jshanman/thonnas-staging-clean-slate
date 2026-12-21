import { resolveRedisUrl } from '../../common/redis-url'

export type RedisKv = {
  get(key: string): Promise<string | null>
  set(key: string, value: string, ttlSeconds?: number): Promise<void>
}

const CART_PREFIX = 'tm:ecom:cart:'
const ORDER_SECRET_PREFIX = 'tm:ecom:order:secret:'
const ORDER_CART_PREFIX = 'tm:ecom:order:cart:'
const DEFAULT_TTL_SECONDS = 60 * 60 * 24

export function cartKey(id: string): string {
  return `${CART_PREFIX}${id}`
}

export function orderSecretKey(secret: string): string {
  return `${ORDER_SECRET_PREFIX}${secret}`
}

export function orderCartKey(cartId: string): string {
  return `${ORDER_CART_PREFIX}${cartId}`
}

/** @intent In-memory Redis stand-in so two store instances can share state in unit tests. */
export function memoryRedisKv(): RedisKv {
  const values = new Map<string, string>()
  return {
    async get(key) {
      return values.get(key) ?? null
    },
    async set(key, value) {
      values.set(key, value)
    },
  }
}

type IoredisLike = {
  get(key: string): Promise<string | null>
  set(key: string, value: string, ...args: Array<string | number>): Promise<unknown>
}

let sharedKv: RedisKv | null | undefined

function ioredisKv(url: string): RedisKv {
  // ioredis is a Medusa transitive dep; npm ci hoists it into node_modules
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Redis = require('ioredis') as new (url: string, opts?: object) => IoredisLike
  const client = new Redis(url, {
    maxRetriesPerRequest: 2,
    connectTimeout: 10_000,
    tls: url.startsWith('rediss://') ? { rejectUnauthorized: false } : undefined,
  })
  return {
    async get(key) {
      return client.get(key)
    },
    async set(key, value, ttlSeconds = DEFAULT_TTL_SECONDS) {
      await client.set(key, value, 'EX', ttlSeconds)
    },
  }
}

/** @intent One Redis client per process when a cache URL is present. */
export function getSharedRedisKv(): RedisKv | null {
  if (sharedKv !== undefined) return sharedKv
  const url = resolveRedisUrl()
  sharedKv = url ? ioredisKv(url) : null
  return sharedKv
}

export function resetSharedRedisKvForTests(): void {
  sharedKv = undefined
}

