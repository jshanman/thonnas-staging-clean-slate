import { persistFlushOnPrimary, PRIMARY_READ_TX } from './persist-flush-on-primary';

class User {
  _id = 'u1';
}

describe('persistFlushOnPrimary', () => {
  it('persists inside a transaction with primary readPreference', async () => {
    const persist = jest.fn();
    const transactional = jest.fn(async (cb: (em: { persist: typeof persist }) => Promise<void>, opts: unknown) => {
      await cb({ persist });
      expect(opts).toEqual(PRIMARY_READ_TX);
    });
    const entity = { _id: 'u1' };

    await persistFlushOnPrimary({ transactional } as never, entity);

    expect(transactional).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith(entity);
  });

  it('creates the entity collection before the primary-read transaction', async () => {
    const persist = jest.fn();
    const createCollection = jest.fn().mockResolvedValue(undefined);
    const transactional = jest.fn(async (cb: (em: { persist: typeof persist }) => Promise<void>) => {
      await cb({ persist });
    });
    const entity = new User();

    await persistFlushOnPrimary(
      {
        transactional,
        getMetadata: () => ({ get: (name: string) => (name === 'User' ? { collection: 'users' } : undefined) }),
        getConnection: () => ({ getDb: () => ({ createCollection }) }),
      } as never,
      entity,
    );

    expect(createCollection).toHaveBeenCalledWith('users');
    expect(transactional).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith(entity);
  });

  it('ignores NamespaceExists when the collection is already there', async () => {
    const persist = jest.fn();
    const createCollection = jest.fn().mockRejectedValue(new Error('NamespaceExists: users already exists'));
    const transactional = jest.fn(async (cb: (em: { persist: typeof persist }) => Promise<void>) => {
      await cb({ persist });
    });

    await persistFlushOnPrimary(
      {
        transactional,
        getMetadata: () => ({ get: () => ({ collection: 'users' }) }),
        getConnection: () => ({ getDb: () => ({ createCollection }) }),
      } as never,
      new User(),
    );

    expect(transactional).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalled();
  });
});

