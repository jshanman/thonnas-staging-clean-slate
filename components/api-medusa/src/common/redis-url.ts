/** @intent Same Redis URL Medusa projectConfig.redisUrl uses — portable THONNAS_CACHE_* first. */
export function resolveRedisUrl(): string | undefined {
  const existing = process.env.REDIS_URL?.trim()
  if (existing) return existing
  const host =
    process.env.THONNAS_CACHE_HOST ||
    process.env.CACHE_REDIS_INTERNAL_HOST ||
    ''
  if (!host.trim()) return undefined
  const port =
    process.env.THONNAS_CACHE_PORT ||
    process.env.CACHE_REDIS_INTERNAL_PORT ||
    '6379'
  const pass =
    process.env.THONNAS_CACHE_PASSWORD ||
    process.env.SECRET__CACHE_REDIS_PASSWORD ||
    process.env.CACHE_REDIS_PASSWORD ||
    ''
  const useTls =
    process.env.THONNAS_CACHE_TLS === 'true' ||
    /\.cache\.amazonaws\.com$/.test(host)
  const scheme = useTls ? 'rediss' : 'redis'
  if (pass) {
    return `${scheme}://:${encodeURIComponent(pass)}@${host}:${port}`
  }
  return `${scheme}://${host}:${port}`
}

