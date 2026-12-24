import { loadEnv, defineConfig } from '@medusajs/framework/utils'
import { resolveRedisUrl } from './src/common/redis-url'
// @intent A bare `require()` whose return value is unused gets tree-shaken out of the compiled
// `.medusa/server/medusa-config.js` by Medusa's build step (confirmed: this line was silently
// missing from the compiled output, so the publishable-key bypass below never ran). An ES
// side-effect import has defined spec semantics and is never eliminated, unlike a discarded
// `require()` expression.
import './src/skip-store-pk-for-ecommerce'

loadEnv(process.env.NODE_ENV || 'development', process.cwd())

// @intent Point Medusa at dedicated DB thonnas_ecommerce via DATABASE_URL.
// Compose hosts must not use TLS; RDS staging/production requires it (pg_hba "no encryption").
const postgresHost = process.env.DBT_POSTGRES_INTERNAL_HOST || ''
const databaseUrl = process.env.DATABASE_URL || ''
const useRdsSsl =
  process.env.THONNAS_ENV === 'staging' ||
  process.env.THONNAS_ENV === 'production' ||
  /\.rds\.amazonaws\.com/.test(postgresHost) ||
  /\.rds\.amazonaws\.com/.test(databaseUrl)

// @intent With a Redis URL (outside tests) the event bus and workflow locks run on Redis, so events survive a restart and a lock holds
// across containers; without one Medusa keeps its in-memory defaults.
const redisUrl = resolveRedisUrl()
const isTest = process.env.NODE_ENV === 'test'
const modules: Array<{ resolve: string; options?: Record<string, unknown> }> = []
if (redisUrl && !isTest) {
  modules.push(
    { resolve: '@medusajs/medusa/event-bus-redis', options: { redisUrl } },
    {
      resolve: '@medusajs/medusa/locking',
      options: {
        providers: [
          { resolve: '@medusajs/medusa/locking-redis', id: 'locking-redis', is_default: true, options: { redisUrl } },
        ],
      },
    },
  )
}

module.exports = defineConfig({
  modules,
  projectConfig: {
    redisUrl,
    databaseUrl: process.env.DATABASE_URL,
    databaseDriverOptions: {
      connection: {
        ssl: useRdsSsl ? { rejectUnauthorized: false } : false,
      },
    },
    http: {
      // `config resolve` leaves the cloned STORE_CORS / ADMIN_CORS / AUTH_CORS empty (cloneFrom runs before the export is written, the same
      // reason the entrypoint rebuilds DATABASE_URL), so fall back to the exported API_MEDUSA_* values; without them a browser call to the
      // Store API is refused by CORS.
      storeCors: (process.env.STORE_CORS || process.env.API_MEDUSA_STORE_CORS)!,
      adminCors: (process.env.ADMIN_CORS || process.env.API_MEDUSA_ADMIN_CORS)!,
      authCors: (process.env.AUTH_CORS || process.env.API_MEDUSA_AUTH_CORS)!,
      jwtSecret: process.env.JWT_SECRET,
      cookieSecret: process.env.COOKIE_SECRET,
    },
  },
})


