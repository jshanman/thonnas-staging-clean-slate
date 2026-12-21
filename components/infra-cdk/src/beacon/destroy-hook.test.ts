import { describe, expect, it, jest } from '@jest/globals';
import { deprovisionAfterDestroy } from './destroy-hook';

describe('destroy hook', () => {
  const run = async (input: Parameters<typeof deprovisionAfterDestroy>[0], fn = jest.fn(async () => undefined)) => {
    const warn = jest.fn();
    const ran = await deprovisionAfterDestroy(input, fn, warn);
    return { ran, fn, warn };
  };

  it('deprovisions on a full production destroy', async () => {
    const { ran, fn } = await run({ env: 'production' });
    expect(ran).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['--strategies', { env: 'production', strategies: ['infra.db.relational'] }],
    ['--target-component', { env: 'production', targetComponents: ['api'] }],
    ['--dry-run', { env: 'production', dryRun: true }],
    ['staging', { env: 'staging' }],
    ['beta', { env: 'beta' }],
  ])('does not deprovision with %s', async (_label, input) => {
    const { ran, fn } = await run(input);
    expect(ran).toBe(false);
    expect(fn).not.toHaveBeenCalled();
  });

  it('a deprovision failure only warns', async () => {
    const { ran, warn } = await run({ env: 'production' }, jest.fn(async () => { throw new Error('nope'); }));
    expect(ran).toBe(true);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('nope'));
  });
});

