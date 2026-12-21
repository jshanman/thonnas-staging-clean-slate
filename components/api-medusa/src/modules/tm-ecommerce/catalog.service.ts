import { CatalogNotFoundError } from './catalog.errors'
import { skusForChannel, toCommerceProduct, visibleOnChannel } from './catalog.mapper'
import type {
  CatalogStore,
  CommerceProduct,
  CommerceSku,
  ListProductsInput,
  Page,
} from './catalog.types'

export type CatalogFacade = {
  listProducts(input: ListProductsInput): Promise<Page<CommerceProduct>>
  getProduct(
    id: string,
    channel: ListProductsInput['channel'],
  ): Promise<CommerceProduct & { skus: CommerceSku[] }>
}

/**
 * @usecase Catalog@1.0.0
 * @intent Channel-aware list/search/detail with empty pages (not errors) and physical SKUs hidden.
 */
export function createCatalogFacade(store: CatalogStore): CatalogFacade {
  return {
    // @usecase Catalog@1.0.0
    async listProducts(input) {
      const page = input.page >= 1 ? Math.floor(input.page) : 1
      const limit = Math.min(100, Math.max(1, Math.floor(input.limit || 20)))
      const q = input.query?.trim().toLowerCase()
      const all = await store.list()
      const filtered = all.filter((record) => {
        if (!visibleOnChannel(record, input.channel)) {
          return false
        }
        if (!q) {
          return true
        }
        const name = record.name.toLowerCase()
        const description = (record.description ?? '').toLowerCase()
        return name.includes(q) || description.includes(q)
      })
      const start = (page - 1) * limit
      const items = filtered
        .slice(start, start + limit)
        .map((record) => toCommerceProduct(record, input.channel))
      return {
        items,
        page,
        limit,
        total: filtered.length,
      }
    },

    // @usecase Catalog@1.0.0
    async getProduct(id, channel) {
      const record = await store.get(id)
      if (!record || !visibleOnChannel(record, channel)) {
        throw new CatalogNotFoundError()
      }
      return {
        ...toCommerceProduct(record, channel),
        skus: skusForChannel(record, channel),
      }
    },
  }
}

export function memoryCatalogStore(
  records: import('./catalog.types').CatalogProductRecord[],
): CatalogStore {
  return {
    async list() {
      return records
    },
    async get(id) {
      return records.find((record) => record.id === id) ?? null
    },
  }
}

