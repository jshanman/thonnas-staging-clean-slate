import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { checkDatabaseHealth } from './check-health'

/**
 * GET /health — process + Postgres for compose healthchecks.
 */
// @intent Return 200 only after a successful Postgres ping.
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as {
    raw: (sql: string) => Promise<unknown>
  }
  const body = await checkDatabaseHealth((sql) => pg.raw(sql))
  res.status(200).json(body)
}

