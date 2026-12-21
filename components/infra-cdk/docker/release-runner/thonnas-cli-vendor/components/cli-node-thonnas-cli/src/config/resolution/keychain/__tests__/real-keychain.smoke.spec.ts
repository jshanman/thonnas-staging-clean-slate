import { describe, expect, it } from '@jest/globals';
import { randomBytes } from 'node:crypto';
import { encodeValue, decodeValue } from '../codec';
import { selectKeychainAdapter } from '../select';

// @intent Gated real round trip through the platform keychain; run manually with THONNAS_KEYCHAIN_SMOKE=1 (never in the default suite)
const enabled = process.env.THONNAS_KEYCHAIN_SMOKE === '1';
const maybe = enabled ? describe : describe.skip;

maybe('real OS keychain smoke', () => {
  it('sets, reads, overwrites, lists and deletes a namespaced entry, then leaves nothing behind', async () => {
    const adapter = selectKeychainAdapter({ THONNAS_KEYCHAIN_ADAPTER: 'auto' }, process.platform);
    expect(adapter).toBeDefined();
    const availability = await adapter!.isAvailable();
    expect(availability).toMatchObject({ available: true });

    const service = `thonnas/smoke-${randomBytes(4).toString('hex')}/development`;
    const account = 'smoke::main:SMOKE_SECRET';
    const first = 'line1\nline2 ünï ✓';
    try {
      expect(await adapter!.get(service, account)).toBeUndefined();
      await adapter!.set(service, account, encodeValue(first));
      expect(decodeValue((await adapter!.get(service, account))!)).toBe(first);
      await adapter!.set(service, account, encodeValue('second'));
      expect(decodeValue((await adapter!.get(service, account))!)).toBe('second');
      if (adapter!.getAll) {
        const t0 = Date.now();
        const all = await adapter!.getAll(service);
        console.info(`[keychain-smoke] getAll took ${Date.now() - t0} ms`);
        expect(decodeValue(all.get(account)!)).toBe('second');
      }
    } finally {
      await adapter!.delete(service, account);
    }
    expect(await adapter!.get(service, account)).toBeUndefined();
    await expect(adapter!.delete(service, account)).resolves.toBeUndefined();
  }, 60_000);
});

