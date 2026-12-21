// @intent Ping Postgres so compose health reflects DB readiness.

/** Visible release probe — change this string to confirm a rolling release. */
export const MEDUSA_RELEASE_MARK = 'feat001-r3'

export type HealthBody = {
  status: 'ok'
  db: 'up'
  releaseMark: string
}

export async function checkDatabaseHealth(
  raw: (sql: string) => Promise<unknown>,
): Promise<HealthBody> {
  await raw('SELECT 1')
  return { status: 'ok', db: 'up', releaseMark: MEDUSA_RELEASE_MARK }
}


