import { CatalogNotFoundError } from './catalog.errors'
import { createCatalogFacade, memoryCatalogStore } from './catalog.service'
import type { CatalogProductRecord } from './catalog.types'

const starter: CatalogProductRecord = {
  id: 'prod_starter',
  name: 'Starter Pack',
  description: 'Digital one-time unlock',
  imageUrl: 'https://img.example/starter.png',
  productType: 'digital',
  currency: 'usd',
  channels: ['web', 'ios', 'android'],
  skus: [
    {
      sku: 'TM-STARTER',
      paymentKind: 'one_time',
      currency: 'usd',
      channelPrices: { web: 999, ios: 1099, android: 999 },
      storeIds: {
        web: { stripePriceId: 'price_web_starter' },
        ios: { appleProductId: 'ios.starter' },
      },
    },
  ],
}

const webOnly: CatalogProductRecord = {
  id: 'prod_web',
  name: 'Web Extra',
  description: 'Sold on web only',
  productType: 'digital',
  currency: 'usd',
  channels: ['web'],
  skus: [
    {
      sku: 'TM-WEB-EXTRA',
      paymentKind: 'one_time',
      currency: 'usd',
      channelPrices: { web: 499 },
      storeIds: { web: { stripePriceId: 'price_web_extra' } },
    },
  ],
}

const physical: CatalogProductRecord = {
  id: 'prod_tee',
  name: 'Cotton Tee',
  description: 'Physical shirt',
  productType: 'physical',
  currency: 'usd',
  channels: ['web'],
  skus: [
    {
      sku: 'TM-TEE-M',
      paymentKind: 'one_time',
      currency: 'usd',
      channelPrices: { web: 2500 },
      storeIds: {},
    },
  ],
}

describe('catalog.service', () => {
  const facade = createCatalogFacade(
    memoryCatalogStore([starter, webOnly, physical]),
  )

  it('isolates products by sales channel', async () => {
    const web = await facade.listProducts({
      channel: 'web',
      page: 1,
      limit: 20,
    })
    const ios = await facade.listProducts({
      channel: 'ios',
      page: 1,
      limit: 20,
    })
    expect(web.items.map((p) => p.id)).toEqual(['prod_starter', 'prod_web'])
    expect(ios.items.map((p) => p.id)).toEqual(['prod_starter'])
  })

  it('paginates 1-based pages', async () => {
    const page1 = await facade.listProducts({
      channel: 'web',
      page: 1,
      limit: 1,
    })
    const page2 = await facade.listProducts({
      channel: 'web',
      page: 2,
      limit: 1,
    })
    expect(page1.items).toHaveLength(1)
    expect(page1.total).toBe(2)
    expect(page2.items).toHaveLength(1)
    expect(page1.items[0].id).not.toBe(page2.items[0].id)
  })

  it('search miss returns an empty page', async () => {
    const miss = await facade.listProducts({
      channel: 'web',
      query: '__no_such_product__',
      page: 1,
      limit: 20,
    })
    expect(miss.items).toEqual([])
    expect(miss.total).toBe(0)
  })

  it('search matches name and description', async () => {
    const byName = await facade.listProducts({
      channel: 'web',
      query: 'starter',
      page: 1,
      limit: 20,
    })
    const byDesc = await facade.listProducts({
      channel: 'web',
      query: 'unlock',
      page: 1,
      limit: 20,
    })
    expect(byName.items[0].id).toBe('prod_starter')
    expect(byDesc.items[0].id).toBe('prod_starter')
  })

  it('hides physical products from list and detail', async () => {
    const list = await facade.listProducts({
      channel: 'web',
      page: 1,
      limit: 20,
    })
    expect(list.items.find((p) => p.id === 'prod_tee')).toBeUndefined()
    await expect(facade.getProduct('prod_tee', 'web')).rejects.toBeInstanceOf(
      CatalogNotFoundError,
    )
  })

  it('getProduct omits SKUs not sold on the channel and 404s unknown ids', async () => {
    const detail = await facade.getProduct('prod_starter', 'ios')
    expect(detail.skus).toHaveLength(1)
    expect(detail.skus[0].priceMinor).toBe(1099)
    expect(detail.skus[0].storeIds?.appleProductId).toBe('ios.starter')
    await expect(facade.getProduct('missing', 'web')).rejects.toBeInstanceOf(
      CatalogNotFoundError,
    )
    await expect(facade.getProduct('prod_web', 'ios')).rejects.toBeInstanceOf(
      CatalogNotFoundError,
    )
  })

  it('empty catalog returns an empty page', async () => {
    const empty = createCatalogFacade(memoryCatalogStore([]))
    const page = await empty.listProducts({
      channel: 'web',
      page: 1,
      limit: 20,
    })
    expect(page).toEqual({ items: [], page: 1, limit: 20, total: 0 })
  })
})

