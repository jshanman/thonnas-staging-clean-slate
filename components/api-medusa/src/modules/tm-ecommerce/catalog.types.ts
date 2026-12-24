// @intent Mirror @thonnas/contracts commerce DTOs without importing Medusa.
// Shapes match arch-thonnas lib/modules/contracts/src/commerce.ts.

export type CommerceChannel = 'web' | 'ios' | 'android'
export type ProductType = 'digital' | 'physical'
export type PaymentKind = 'one_time' | 'subscription'

export const COMMERCE_CHANNELS: readonly CommerceChannel[] = [
  'web',
  'ios',
  'android',
]

export interface CommerceStoreIds {
  stripePriceId?: string
  appleProductId?: string
  googleProductId?: string
}

export interface CommerceProduct {
  id: string
  name: string
  description?: string
  imageUrl?: string
  productType: ProductType
  startingPriceMinor: number
  currency: string
}

export interface CommerceSku {
  sku: string
  productId: string
  priceMinor: number
  currency: string
  paymentKind: PaymentKind
  interval?: 'week' | 'month' | 'year'
  storeIds?: CommerceStoreIds
}

export interface Page<T> {
  items: T[]
  page: number
  limit: number
  total: number
}

export interface CatalogSkuRecord {
  sku: string
  title?: string
  paymentKind: PaymentKind
  interval?: 'week' | 'month' | 'year'
  currency: string
  /** Per-channel price in minor units. Missing channel ⇒ SKU not sold there. */
  channelPrices: Partial<Record<CommerceChannel, number>>
  storeIds: Partial<Record<CommerceChannel, CommerceStoreIds>>
  /** Pass-through from metadata.thonnasPermissionIds. Unlock ids only. */
  permissionIds?: string[]
}

export interface CatalogProductRecord {
  id: string
  name: string
  description?: string
  imageUrl?: string
  productType: ProductType
  currency: string
  channels: CommerceChannel[]
  skus: CatalogSkuRecord[]
}

export interface CatalogStore {
  list(): Promise<CatalogProductRecord[]>
  get(id: string): Promise<CatalogProductRecord | null>
}

export interface ListProductsInput {
  channel: CommerceChannel
  query?: string
  page: number
  limit: number
}

