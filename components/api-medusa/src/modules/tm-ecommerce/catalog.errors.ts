export class CatalogValidationError extends Error {
  readonly status = 400
  constructor(message: string) {
    super(message)
    this.name = 'CatalogValidationError'
  }
}

export class CatalogNotFoundError extends Error {
  readonly status = 404
  constructor(message = 'Product not found') {
    super(message)
    this.name = 'CatalogNotFoundError'
  }
}

export function isCommerceChannel(
  value: unknown,
): value is import('./catalog.types').CommerceChannel {
  return value === 'web' || value === 'ios' || value === 'android'
}

export function parseCatalogQuery(query: Record<string, unknown> | undefined): {
  channel: import('./catalog.types').CommerceChannel
  q?: string
  page: number
  limit: number
} {
  const rawChannel = query?.channel
  const channel = Array.isArray(rawChannel) ? rawChannel[0] : rawChannel
  if (!isCommerceChannel(channel)) {
    throw new CatalogValidationError(
      'Query parameter channel is required and must be web, ios, or android',
    )
  }
  const rawQ = query?.q
  const q = Array.isArray(rawQ) ? rawQ[0] : rawQ
  const rawPage = query?.page
  const rawLimit = query?.limit
  const pageVal = Number(Array.isArray(rawPage) ? rawPage[0] : rawPage ?? 1)
  const limitVal = Number(Array.isArray(rawLimit) ? rawLimit[0] : rawLimit ?? 20)
  const page = Number.isFinite(pageVal) && pageVal >= 1 ? Math.floor(pageVal) : 1
  const limit = Number.isFinite(limitVal)
    ? Math.min(100, Math.max(1, Math.floor(limitVal)))
    : 20
  return {
    channel,
    q: typeof q === 'string' && q.length ? q : undefined,
    page,
    limit,
  }
}

