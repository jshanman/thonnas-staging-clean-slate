import { NoopSearchThonnasAdapter } from './noop-search-thonnas.adapter';

describe('NoopSearchThonnasAdapter', () => {
  it('should not throw on index and delete, and search returns empty results', async () => {
    const adapter = new NoopSearchThonnasAdapter();
    await expect(adapter.index([{ id: '1', title: 'pkg' }])).resolves.toBeUndefined();
    await expect(adapter.delete(['1'])).resolves.toBeUndefined();
    await expect(adapter.search({ text: 'pkg' })).resolves.toEqual({ hits: [], total: 0 });
  });
});

