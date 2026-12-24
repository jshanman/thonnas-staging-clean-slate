import { createMedusaCatalogStore } from './catalog.medusa-store'

describe('catalog.medusa-store', () => {
  it('returns null when query.graph ignores the id filter', async () => {
    const store = createMedusaCatalogStore({
      resolve: () => ({
        graph: async () => ({
          data: [{ id: 'prod_other', title: 'Wrong', metadata: {} }],
        }),
      }),
    })
    await expect(store.get('prod_wanted')).resolves.toBeNull()
  })

  it('maps the row when id matches', async () => {
    const store = createMedusaCatalogStore({
      resolve: () => ({
        graph: async () => ({
          data: [
            {
              id: 'prod_wanted',
              title: 'Wanted',
              metadata: { thonnasProductType: 'digital' },
              sales_channels: [{ name: 'web' }],
              variants: [
                {
                  sku: 'TM-X',
                  metadata: { thonnasChannelPrices: { web: 100 } },
                },
              ],
            },
          ],
        }),
      }),
    })
    const row = await store.get('prod_wanted')
    expect(row?.id).toBe('prod_wanted')
    expect(row?.name).toBe('Wanted')
  })
})

