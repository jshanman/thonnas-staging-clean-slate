import { toCatalogRecord, toCommerceProduct, visibleOnChannel } from './catalog.mapper'

const medusaProduct = {
  id: 'prod_1',
  title: 'Starter Pack',
  description: 'Digital one-time unlock',
  thumbnail: 'https://img.example/starter.png',
  metadata: { thonnasProductType: 'digital' },
  sales_channels: [{ name: 'web' }, { name: 'ios' }],
  variants: [
    {
      sku: 'TM-STARTER',
      metadata: {
        thonnasPaymentKind: 'one_time',
        thonnasChannelPrices: { web: 999, ios: 1099 },
        thonnasStoreIds: {
          web: { stripePriceId: 'price_web_starter' },
          ios: { appleProductId: 'ios.starter' },
        },
      },
      prices: [{ amount: 9.99, currency_code: 'usd' }],
    },
  ],
}

describe('catalog.mapper', () => {
  it('maps Medusa records to CommerceProduct with channel price and store ids', () => {
    const record = toCatalogRecord(medusaProduct)
    const product = toCommerceProduct(record, 'web')
    expect(product.name).toBe('Starter Pack')
    expect(product.imageUrl).toContain('starter')
    expect(product.startingPriceMinor).toBe(999)
    expect(product.currency).toBe('usd')
    expect(record.skus[0].storeIds.ios?.appleProductId).toBe('ios.starter')
    expect(toCommerceProduct(record, 'ios').startingPriceMinor).toBe(1099)
  })

  it('hides physical products from the storefront', () => {
    const record = toCatalogRecord({
      ...medusaProduct,
      metadata: { thonnasProductType: 'physical' },
    })
    expect(visibleOnChannel(record, 'web')).toBe(false)
  })

  it('omits a channel that has no thonnasChannelPrices entry', () => {
    const record = toCatalogRecord({
      ...medusaProduct,
      variants: [
        {
          sku: 'TM-STARTER',
          metadata: {
            thonnasPaymentKind: 'one_time',
            thonnasChannelPrices: { web: 999 },
            thonnasChannels: ['web', 'ios'],
          },
          prices: [{ amount: 9.99, currency_code: 'usd' }],
        },
      ],
    })
    expect(record.skus[0].channelPrices.web).toBe(999)
    expect(record.skus[0].channelPrices.ios).toBeUndefined()
    expect(visibleOnChannel(record, 'ios')).toBe(false)
  })

  it('hides products without thonnasProductType digital', () => {
    const record = toCatalogRecord({
      ...medusaProduct,
      metadata: {},
    })
    expect(record.productType).toBe('physical')
    expect(visibleOnChannel(record, 'web')).toBe(false)
  })
})

