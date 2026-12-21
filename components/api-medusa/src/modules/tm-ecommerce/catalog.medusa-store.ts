import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { toCatalogRecord } from './catalog.mapper'
import type { CatalogProductRecord, CatalogStore } from './catalog.types'

type Scope = {
  resolve: (key: unknown) => {
    graph: (input: {
      entity: string
      fields: string[]
      filters?: Record<string, unknown>
    }) => Promise<{ data: unknown[] }>
  }
}

const PRODUCT_FIELDS = [
  'id',
  'title',
  'description',
  'thumbnail',
  'metadata',
  'images.url',
  'variants.id',
  'variants.sku',
  'variants.title',
  'variants.metadata',
  'variants.prices.amount',
  'variants.prices.currency_code',
  'sales_channels.id',
  'sales_channels.name',
]

/**
 * Live Medusa Query adapter. Not exported from the public barrel.
 */
export function createMedusaCatalogStore(scope: Scope): CatalogStore {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY)
  return {
    async list() {
      const { data } = await query.graph({
        entity: 'product',
        fields: PRODUCT_FIELDS,
        filters: { status: 'published' },
      })
      return (data ?? []).map((row) =>
        toCatalogRecord(row as Parameters<typeof toCatalogRecord>[0]),
      )
    },
    async get(id) {
      const { data } = await query.graph({
        entity: 'product',
        fields: PRODUCT_FIELDS,
        filters: { id },
      })
      const row = data?.[0] as { id?: string } | undefined
      if (!row || row.id !== id) {
        return null
      }
      return toCatalogRecord(row as Parameters<typeof toCatalogRecord>[0])
    },
  }
}

export function recordsFromMedusaRows(rows: unknown[]): CatalogProductRecord[] {
  return rows.map((row) =>
    toCatalogRecord(row as Parameters<typeof toCatalogRecord>[0]),
  )
}

