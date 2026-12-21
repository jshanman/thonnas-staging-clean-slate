import { resolveRedisUrl } from './redis-url'

describe('resolveRedisUrl', () => {
  const keys = [
    'REDIS_URL',
    'THONNAS_CACHE_HOST',
    'THONNAS_CACHE_PORT',
    'THONNAS_CACHE_PASSWORD',
    'THONNAS_CACHE_TLS',
    'CACHE_REDIS_INTERNAL_HOST',
    'CACHE_REDIS_INTERNAL_PORT',
    'CACHE_REDIS_PASSWORD',
    'SECRET__CACHE_REDIS_PASSWORD',
  ]
  const prev: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const key of keys) {
      prev[key] = process.env[key]
      delete process.env[key]
    }
  })

  afterEach(() => {
    for (const key of keys) {
      if (prev[key] === undefined) delete process.env[key]
      else process.env[key] = prev[key]
    }
  })

  it('prefers REDIS_URL', () => {
    process.env.REDIS_URL = 'redis://local:6379'
    process.env.THONNAS_CACHE_HOST = 'ignored'
    expect(resolveRedisUrl()).toBe('redis://local:6379')
  })

  it('builds rediss URL from portable cache env', () => {
    process.env.THONNAS_CACHE_HOST = 'master.demo.cache.amazonaws.com'
    process.env.THONNAS_CACHE_PORT = '6379'
    process.env.THONNAS_CACHE_PASSWORD = 's3cret'
    process.env.THONNAS_CACHE_TLS = 'true'
    expect(resolveRedisUrl()).toBe(
      'rediss://:s3cret@master.demo.cache.amazonaws.com:6379',
    )
  })

  it('returns undefined without host or REDIS_URL', () => {
    expect(resolveRedisUrl()).toBeUndefined()
  })
})

