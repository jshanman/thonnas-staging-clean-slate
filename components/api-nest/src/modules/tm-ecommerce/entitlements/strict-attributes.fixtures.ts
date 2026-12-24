import type { AttributeValue, ThonnasEvents, UserAttributesPort } from '@thonnas/contracts';
import { createInMemoryUserAttributesPort } from '@thonnas/contracts';

// @intent A `UserAttributesPort` double that enforces the name rule of the REAL provider (`tm-user`'s `ATTRIBUTE_NAME_PATTERN = /^[A-Za-z0-9_-]+$/`, `user-attributes.service.ts`):
// the contract's own in-memory double accepts any key, so a projection tested only against it can write names the real store refuses (found in the Phase 13 plan review). Every
// write and delete checks the namespace and the key; a reserved name is refused as the provider refuses it.

export const REAL_PROVIDER_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const RESERVED = new Set(['__proto__']);

export class AttributeNameError extends Error {
  readonly code = 'invalid_input' as const;
  constructor(what: string, name: string) {
    super(`invalid attribute ${what}: ${JSON.stringify(name)}`);
    this.name = 'UserAttributesError';
  }
}

const check = (what: 'namespace' | 'key', name: unknown): void => {
  if (typeof name !== 'string' || !REAL_PROVIDER_NAME_PATTERN.test(name) || RESERVED.has(name)) throw new AttributeNameError(what, String(name));
};

export function createStrictUserAttributesPort(events: ThonnasEvents): UserAttributesPort & { written(): string[] } {
  const inner = createInMemoryUserAttributesPort(events);
  const written = new Set<string>();
  return {
    getNamespace: (u, n) => inner.getNamespace(u, n),
    get: (u, n, k) => inner.get(u, n, k),
    async patch(userId: string, namespace: string, keys: Record<string, AttributeValue>) {
      check('namespace', namespace);
      for (const key of Object.keys(keys)) check('key', key);
      for (const key of Object.keys(keys)) written.add(key);
      return inner.patch(userId, namespace, keys);
    },
    async deleteKey(userId: string, namespace: string, key: string) {
      check('namespace', namespace);
      check('key', key);
      return inner.deleteKey(userId, namespace, key);
    },
    async patchIfAbsent(userId: string, namespace: string, keys: Record<string, AttributeValue>) {
      check('namespace', namespace);
      for (const key of Object.keys(keys)) check('key', key);
      return inner.patchIfAbsent(userId, namespace, keys);
    },
    written: () => [...written],
  };
}

