import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createDeferredCatalogSkuLookup } from './deferred-sku-lookup.js';

describe('createDeferredCatalogSkuLookup', () => {
  it('returns null when no container can be resolved', async () => {
    const lookup = createDeferredCatalogSkuLookup({
      resolveContainer: () => undefined,
      retries: 0,
    });
    assert.equal(await lookup.findSkuRecord('TM-STARTER'), null);
  });

  it('looks up permissionIds after a container arrives on a later attempt', async () => {
    let calls = 0;
    const lookup = createDeferredCatalogSkuLookup({
      retries: 2,
      retryDelayMs: 1,
      resolveContainer: () => {
        calls += 1;
        if (calls < 2) return undefined;
        return { resolve() { return { graph: async () => ({ data: [] }) }; } };
      },
      createLookup: () => ({
        async findSkuRecord(sku) {
          return { sku, permissionIds: ['tm.starter'] };
        },
      }),
    });
    const record = await lookup.findSkuRecord('TM-STARTER');
    assert.deepEqual(record, { sku: 'TM-STARTER', permissionIds: ['tm.starter'] });
    assert.equal(calls, 2);
  });
});

