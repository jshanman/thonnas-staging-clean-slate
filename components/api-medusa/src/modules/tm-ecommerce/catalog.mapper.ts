// Medusa types stay in this file only (not exported from the barrel).
import type {
  CatalogProductRecord,
  CatalogSkuRecord,
  CommerceChannel,
  CommerceProduct,
  CommerceSku,
  CommerceStoreIds,
  PaymentKind,
  ProductType,
} from './catalog.types'
import { COMMERCE_CHANNELS } from './catalog.types'

type MedusaMoneyAmount = {
  amount?: number | string
  currency_code?: string
}

type MedusaVariant = {
  id?: string
  sku?: string | null
  title?: string
  metadata?: Record<string, unknown> | null
  prices?: MedusaMoneyAmount[]
}

type MedusaSalesChannel = {
  id?: string
  name?: string
}

type MedusaProduct = {
  id: string
  title?: string
  description?: string | null
  thumbnail?: string | null
  images?: { url?: string }[]
  metadata?: Record<string, unknown> | null
  variants?: MedusaVariant[]
  sales_channels?: MedusaSalesChannel[]
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function asChannel(value: unknown): CommerceChannel | null {
  return value === 'web' || value === 'ios' || value === 'android'
    ? value
    : null
}

function readProductType(metadata: Record<string, unknown>): ProductType {
  return metadata.thonnasProductType === 'digital' ? 'digital' : 'physical'
}

function readPaymentKind(metadata: Record<string, unknown>): PaymentKind {
  return metadata.thonnasPaymentKind === 'subscription'
    ? 'subscription'
    : 'one_time'
}

function readInterval(
  metadata: Record<string, unknown>,
): CatalogSkuRecord['interval'] {
  const value = metadata.thonnasInterval
  return value === 'week' || value === 'month' || value === 'year'
    ? value
    : undefined
}

function readChannelPrices(
  metadata: Record<string, unknown>,
  _fallbackMinor: number,
  channels: CommerceChannel[],
): Partial<Record<CommerceChannel, number>> {
  const raw = asRecord(metadata.thonnasChannelPrices)
  const prices: Partial<Record<CommerceChannel, number>> = {}
  for (const channel of channels) {
    if (!Object.prototype.hasOwnProperty.call(raw, channel)) {
      continue
    }
    const n = Number(raw[channel])
    if (Number.isFinite(n)) {
      prices[channel] = Math.round(n)
    }
  }
  return prices
}

function readPermissionIds(
  metadata: Record<string, unknown>,
): string[] | undefined {
  const raw = metadata.thonnasPermissionIds
  if (!Array.isArray(raw)) {
    return undefined
  }
  const ids = raw.filter((id): id is string => typeof id === 'string' && id.length > 0)
  return ids.length ? ids : undefined
}

function readStoreIds(
  metadata: Record<string, unknown>,
): Partial<Record<CommerceChannel, CommerceStoreIds>> {
  const raw = asRecord(metadata.thonnasStoreIds)
  const out: Partial<Record<CommerceChannel, CommerceStoreIds>> = {}
  for (const channel of COMMERCE_CHANNELS) {
    const entry = asRecord(raw[channel])
    const ids: CommerceStoreIds = {}
    if (typeof entry.stripePriceId === 'string') {
      ids.stripePriceId = entry.stripePriceId
    }
    if (typeof entry.appleProductId === 'string') {
      ids.appleProductId = entry.appleProductId
    }
    if (typeof entry.googleProductId === 'string') {
      ids.googleProductId = entry.googleProductId
    }
    if (Object.keys(ids).length) {
      out[channel] = ids
    }
  }
  return out
}

function fallbackPriceMinor(prices: MedusaMoneyAmount[] | undefined): {
  minor: number
  currency: string
} {
  const first = prices?.[0]
  const amount = Number(first?.amount ?? 0)
  // Official Medusa seed uses major units (10 = 10.00).
  const minor = Number.isFinite(amount) ? Math.round(amount * 100) : 0
  return { minor, currency: first?.currency_code ?? 'usd' }
}

function productChannels(product: MedusaProduct): CommerceChannel[] {
  const names = (product.sales_channels ?? [])
    .map((ch) => asChannel(ch.name))
    .filter((ch): ch is CommerceChannel => ch !== null)
  return [...new Set(names)]
}

/**
 * Map a Medusa product (query.graph shape) to an internal catalog record.
 */
export function toCatalogRecord(product: MedusaProduct): CatalogProductRecord {
  const metadata = asRecord(product.metadata)
  const channels = productChannels(product)
  const imageUrl = product.thumbnail || product.images?.[0]?.url || undefined
  const skus: CatalogSkuRecord[] = (product.variants ?? []).map((variant) => {
    const vm = asRecord(variant.metadata)
    const fallback = fallbackPriceMinor(variant.prices)
    const skuChannels =
      Array.isArray(vm.thonnasChannels) && vm.thonnasChannels.length
        ? (vm.thonnasChannels as unknown[])
            .map(asChannel)
            .filter((ch): ch is CommerceChannel => ch !== null)
        : channels
    return {
      sku: variant.sku || variant.id || 'unknown',
      title: variant.title,
      paymentKind: readPaymentKind(vm),
      interval: readInterval(vm),
      currency: fallback.currency,
      channelPrices: readChannelPrices(vm, fallback.minor, skuChannels),
      storeIds: readStoreIds(vm),
      permissionIds: readPermissionIds(vm),
    }
  })
  return {
    id: product.id,
    name: product.title ?? '',
    description: product.description ?? undefined,
    imageUrl,
    productType: readProductType(metadata),
    currency: skus[0]?.currency ?? 'usd',
    channels,
    skus,
  }
}

export function skusForChannel(
  record: CatalogProductRecord,
  channel: CommerceChannel,
): CommerceSku[] {
  return record.skus
    .filter((sku) => sku.channelPrices[channel] !== undefined)
    .map((sku) => ({
      sku: sku.sku,
      productId: record.id,
      priceMinor: sku.channelPrices[channel] as number,
      currency: sku.currency,
      paymentKind: sku.paymentKind,
      interval: sku.interval,
      storeIds: sku.storeIds[channel],
    }))
}

export function toCommerceProduct(
  record: CatalogProductRecord,
  channel: CommerceChannel,
): CommerceProduct {
  const skus = skusForChannel(record, channel)
  const starting = skus.reduce(
    (min, sku) => Math.min(min, sku.priceMinor),
    skus[0]?.priceMinor ?? 0,
  )
  return {
    id: record.id,
    name: record.name,
    description: record.description,
    imageUrl: record.imageUrl,
    productType: record.productType,
    startingPriceMinor: starting,
    currency: record.currency,
  }
}

export function visibleOnChannel(
  record: CatalogProductRecord,
  channel: CommerceChannel,
): boolean {
  if (record.productType !== 'digital') {
    return false
  }
  if (!record.channels.includes(channel)) {
    return false
  }
  return skusForChannel(record, channel).length > 0
}

