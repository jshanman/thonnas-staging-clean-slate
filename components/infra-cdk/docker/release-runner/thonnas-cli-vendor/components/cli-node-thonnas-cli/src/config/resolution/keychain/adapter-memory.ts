import type { KeychainAdapter } from './types';

// @intent Per-process in-memory adapter for tests and demos (THONNAS_KEYCHAIN_ADAPTER=memory); nothing is persisted
export function createMemoryAdapter(): KeychainAdapter & { dump(): Map<string, string> } {
  const store = new Map<string, string>();
  const k = (service: string, account: string): string => `${service}\u0000${account}`;
  return {
    id: 'memory',
    async isAvailable() {
      return { available: true };
    },
    async get(service, account) {
      return store.get(k(service, account));
    },
    async set(service, account, encoded) {
      store.set(k(service, account), encoded);
    },
    async delete(service, account) {
      store.delete(k(service, account));
    },
    async getAll(service) {
      const out = new Map<string, string>();
      for (const [key, value] of store) {
        const [svc, account] = key.split('\u0000');
        if (svc === service) out.set(account, value);
      }
      return out;
    },
    dump: () => new Map(store),
  };
}

