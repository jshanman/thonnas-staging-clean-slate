export type ResolveContainer = () =>
  | Promise<{ resolve: (key: unknown) => unknown } | undefined>
  | { resolve: (key: unknown) => unknown }
  | undefined;

export type CatalogSkuRecord = {
  sku: string;
  permissionIds?: string[];
};

export type EntitlementSkuLookup = {
  findSkuRecord(sku: string): Promise<CatalogSkuRecord | null>;
};

const QUERY = 'query';

function hasQueryGraph(container: { resolve: (key: unknown) => unknown }): boolean {
  try {
    const query = container.resolve(QUERY) as { graph?: unknown } | undefined;
    return Boolean(query && typeof query.graph === 'function');
  } catch {
    return false;
  }
}

/** @intent Prefer an explicit Medusa scope, then the process-wide framework container. */
export async function resolveMedusaQueryContainer(
  explicit?: { resolve: (key: unknown) => unknown },
): Promise<{ resolve: (key: unknown) => unknown } | undefined> {
  const candidates: Array<{ resolve: (key: unknown) => unknown } | undefined> = [explicit];
  try {
    const framework = await import('@medusajs/framework');
    if (framework.container) {
      candidates.push(framework.container as { resolve: (key: unknown) => unknown });
    }
  } catch {
    // unit tests / hosts without @medusajs/framework
  }
  for (const container of candidates) {
    if (container?.resolve && hasQueryGraph(container)) {
      return container;
    }
  }
  return undefined;
}

async function createDefaultLookup(
  container: { resolve: (key: unknown) => unknown },
): Promise<EntitlementSkuLookup> {
  const { createMedusaCatalogStore } = await import('../tm-ecommerce/catalog.medusa-store.js');
  const { createCatalogSkuLookup } = await import('../tm-ecommerce/cart.service.js');
  return createCatalogSkuLookup(
    createMedusaCatalogStore(container as Parameters<typeof createMedusaCatalogStore>[0]),
  );
}

/**
 * @intent Auto-start has no container; resolve Query on first SKU lookup, not at import.
 */
export function createDeferredCatalogSkuLookup(options?: {
  resolveContainer?: ResolveContainer;
  createLookup?: (container: { resolve: (key: unknown) => unknown }) => EntitlementSkuLookup;
  retries?: number;
  retryDelayMs?: number;
}): EntitlementSkuLookup {
  const retries = options?.retries ?? 12;
  const retryDelayMs = options?.retryDelayMs ?? 250;

  return {
    async findSkuRecord(sku: string) {
      for (let attempt = 0; attempt <= retries; attempt++) {
        const container = await Promise.resolve(
          options?.resolveContainer
            ? options.resolveContainer()
            : resolveMedusaQueryContainer(),
        );
        if (container) {
          const lookup = options?.createLookup
            ? options.createLookup(container)
            : await createDefaultLookup(container);
          return lookup.findSkuRecord(sku);
        }
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
        }
      }
      return null;
    },
  };
}

