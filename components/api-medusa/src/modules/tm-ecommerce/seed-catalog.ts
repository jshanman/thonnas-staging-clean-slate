import type { ExecArgs } from '@medusajs/framework/types'
import {
  ContainerRegistrationKeys,
  Modules,
  ProductStatus,
} from '@medusajs/framework/utils'
import {
  createProductsWorkflow,
  createSalesChannelsWorkflow,
} from '@medusajs/medusa/core-flows'
import type { CommerceChannel } from './catalog.types'

const CHANNELS: { name: CommerceChannel; description: string }[] = [
  { name: 'web', description: 'Thonnas web storefront' },
  { name: 'ios', description: 'Thonnas iOS App Store channel' },
  { name: 'android', description: 'Thonnas Android Play channel' },
]

type SeedSku = {
  title: string
  sku: string
  paymentKind: 'one_time' | 'subscription'
  interval?: 'week' | 'month' | 'year'
  prices: Record<CommerceChannel, number>
  storeIds: Partial<
    Record<
      CommerceChannel,
      {
        stripePriceId?: string
        appleProductId?: string
        googleProductId?: string
      }
    >
  >
  channels: CommerceChannel[]
  permissionIds?: string[]
}

type SeedProduct = {
  seedId: string
  title: string
  handle: string
  description: string
  productType: 'digital' | 'physical'
  imageUrl: string
  sku: SeedSku
}

const SEEDS: SeedProduct[] = [
  {
    seedId: 'tm-digital-onetime',
    title: 'Starter Pack',
    handle: 'tm-starter-pack',
    description: 'Digital one-time unlock for the example catalog.',
    productType: 'digital',
    imageUrl: 'https://medusa-public-images.s3.eu-west-1.amazonaws.com/tee-black-front.png',
    sku: {
      title: 'Starter',
      sku: 'TM-STARTER',
      paymentKind: 'one_time',
      prices: { web: 999, ios: 1099, android: 999 },
      storeIds: {
        web: { stripePriceId: 'price_web_starter' },
        ios: { appleProductId: 'ios.starter' },
        android: { googleProductId: 'android.starter' },
      },
      channels: ['web', 'ios', 'android'],
      permissionIds: ['tm.starter'],
    },
  },
  {
    seedId: 'tm-digital-subscription',
    title: 'Pro Monthly',
    handle: 'tm-pro-monthly',
    description: 'Digital subscription billed monthly.',
    productType: 'digital',
    imageUrl: 'https://medusa-public-images.s3.eu-west-1.amazonaws.com/sweatshirt-vintage-front.png',
    sku: {
      title: 'Pro / month',
      sku: 'TM-PRO-MONTH',
      paymentKind: 'subscription',
      interval: 'month',
      prices: { web: 1499, ios: 1599, android: 1499 },
      storeIds: {
        web: { stripePriceId: 'price_web_pro_month' },
        ios: { appleProductId: 'ios.pro.month' },
        android: { googleProductId: 'android.pro.month' },
      },
      channels: ['web', 'ios', 'android'],
      permissionIds: ['tm.pro'],
    },
  },
  {
    seedId: 'tm-web-only',
    title: 'Web Extra',
    handle: 'tm-web-only-extra',
    description: 'Digital add-on sold only on the web channel.',
    productType: 'digital',
    imageUrl: 'https://medusa-public-images.s3.eu-west-1.amazonaws.com/shorts-vintage-front.png',
    sku: {
      title: 'Web extra',
      sku: 'TM-WEB-EXTRA',
      paymentKind: 'one_time',
      prices: { web: 499, ios: 499, android: 499 },
      storeIds: { web: { stripePriceId: 'price_web_extra' } },
      channels: ['web'],
      permissionIds: ['tm.web_extra'],
    },
  },
  {
    seedId: 'tm-physical-tee',
    title: 'Cotton Tee',
    handle: 'tm-cotton-tee',
    description: 'Physical product hidden from the Thonnas storefront facade.',
    productType: 'physical',
    imageUrl: 'https://medusa-public-images.s3.eu-west-1.amazonaws.com/tee-white-front.png',
    sku: {
      title: 'Tee / M',
      sku: 'TM-TEE-M',
      paymentKind: 'one_time',
      prices: { web: 2500, ios: 2500, android: 2500 },
      storeIds: {},
      channels: ['web'],
    },
  },
]

/**
 * Idempotent Thonnas catalog seed. Coexists with Medusa initial-data-seed
 * (does not replace the default sales channel).
 */
export default async function seedCatalog({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: existingChannels } = await query.graph({
    entity: 'sales_channel',
    fields: ['id', 'name'],
  })
  const channelIds: Record<string, string> = {}
  for (const row of existingChannels ?? []) {
    const ch = row as { id: string; name: string }
    channelIds[ch.name] = ch.id
  }

  const missing = CHANNELS.filter((ch) => !channelIds[ch.name])
  if (missing.length) {
    const { result } = await createSalesChannelsWorkflow(container).run({
      input: {
        salesChannelsData: missing.map((ch) => ({
          name: ch.name,
          description: ch.description,
        })),
      },
    })
    for (const created of result) {
      channelIds[created.name] = created.id
      logger.info(`Created sales channel ${created.name}`)
    }
  }

  const { data: existingProducts } = await query.graph({
    entity: 'product',
    fields: ['id', 'handle', 'metadata'],
  })
  const handles = new Set(
    (existingProducts ?? []).map((row) => (row as { handle?: string }).handle),
  )

  const toCreate = SEEDS.filter((seed) => !handles.has(seed.handle))
  if (toCreate.length) {
  await createProductsWorkflow(container).run({
    input: {
      products: toCreate.map((seed) => ({
        title: seed.title,
        handle: seed.handle,
        description: seed.description,
        status: ProductStatus.PUBLISHED,
        thumbnail: seed.imageUrl,
        images: [{ url: seed.imageUrl }],
        metadata: {
          thonnasSeedId: seed.seedId,
          thonnasProductType: seed.productType,
        },
        options: [{ title: 'Default', values: ['Default'] }],
        variants: [
          {
            title: seed.sku.title,
            sku: seed.sku.sku,
            options: { Default: 'Default' },
            metadata: {
              thonnasPaymentKind: seed.sku.paymentKind,
              thonnasInterval: seed.sku.interval ?? null,
              thonnasChannels: seed.sku.channels,
              thonnasChannelPrices: seed.sku.prices,
              thonnasStoreIds: seed.sku.storeIds,
              thonnasPermissionIds: seed.sku.permissionIds ?? [],
            },
            prices: [
              {
                amount: seed.sku.prices.web / 100,
                currency_code: 'usd',
              },
            ],
          },
        ],
        sales_channels: seed.sku.channels
          .map((name) => channelIds[name])
          .filter(Boolean)
          .map((id) => ({ id })),
      })),
    },
  })
  logger.info(`Seeded ${toCreate.length} Thonnas catalog product(s)`)
  } else {
    logger.info('Thonnas catalog seed already present')
  }

  const productModule = container.resolve(Modules.PRODUCT)
  const { data: seeded } = await query.graph({
    entity: 'product',
    fields: ['handle', 'variants.id', 'variants.metadata'],
  })
  const updates: { id: string; metadata: Record<string, unknown> }[] = []
  for (const seed of SEEDS) {
    const product = (seeded ?? []).find(
      (row) => (row as { handle?: string }).handle === seed.handle,
    ) as
      | { variants?: { id?: string; metadata?: Record<string, unknown> }[] }
      | undefined
    const variant = product?.variants?.[0]
    if (!variant?.id) {
      continue
    }
    updates.push({
      id: variant.id,
      metadata: {
        ...(variant.metadata ?? {}),
        thonnasPermissionIds: seed.sku.permissionIds ?? [],
        thonnasStoreIds: seed.sku.storeIds,
        thonnasPaymentKind: seed.sku.paymentKind,
        thonnasInterval: seed.sku.interval ?? null,
        thonnasChannels: seed.sku.channels,
        thonnasChannelPrices: seed.sku.prices,
      },
    })
  }
  for (const update of updates) {
    await productModule.updateProductVariants(update.id, {
      metadata: update.metadata,
    })
  }
  if (updates.length) {
    logger.info(
      `Updated permissionIds and store ids on ${updates.length} seed variant(s)`,
    )
  }
}

