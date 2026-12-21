import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { BootstrapPermissionError, isBootstrapped, resetBootstrapCacheForTest } from './bootstrap-check';

const namedError = (name: string, message = name): Error => Object.assign(new Error(message), { name });

beforeEach(() => resetBootstrapCacheForTest());

describe('isBootstrapped', () => {
  it('is true when the SSM version parameter exists (and caches the answer)', async () => {
    const send = jest.fn(async () => ({}));
    expect(await isBootstrapped('000000000000', 'us-east-1', { deps: { ssm: { send } as never } })).toBe(true);
    expect(await isBootstrapped('000000000000', 'us-east-1', { deps: { ssm: { send } as never } })).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('is false when the parameter is absent and no fallback is requested (real-AWS behavior)', async () => {
    const ssm = { send: jest.fn(async () => { throw namedError('ParameterNotFound'); }) };
    const cloudFormation = { send: jest.fn(async () => ({ Stacks: [{ StackStatus: 'CREATE_COMPLETE' }] })) };
    expect(await isBootstrapped('1', 'us-east-1', { deps: { ssm: ssm as never, cloudFormation: cloudFormation as never } })).toBe(false);
    expect(cloudFormation.send).not.toHaveBeenCalled();
  });

  it('with the fallback, accepts a healthy CDKToolkit stack when the parameter is absent', async () => {
    const ssm = { send: async () => { throw namedError('ParameterNotFound'); } };
    for (const status of ['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE']) {
      resetBootstrapCacheForTest();
      const cloudFormation = { send: async () => ({ Stacks: [{ StackStatus: status }] }) };
      expect(
        await isBootstrapped('1', 'us-east-1', { cloudFormationFallback: true, deps: { ssm: ssm as never, cloudFormation: cloudFormation as never } }),
      ).toBe(true);
    }
  });

  it('with the fallback, rejects an unhealthy or missing CDKToolkit stack', async () => {
    const ssm = { send: async () => { throw namedError('ParameterNotFound'); } };
    const failed = { send: async () => ({ Stacks: [{ StackStatus: 'ROLLBACK_COMPLETE' }] }) };
    expect(
      await isBootstrapped('1', 'us-east-1', { cloudFormationFallback: true, deps: { ssm: ssm as never, cloudFormation: failed as never } }),
    ).toBe(false);

    resetBootstrapCacheForTest();
    const missing = { send: async () => { throw namedError('ValidationError', 'Stack with id CDKToolkit does not exist'); } };
    expect(
      await isBootstrapped('1', 'us-east-1', { cloudFormationFallback: true, deps: { ssm: ssm as never, cloudFormation: missing as never } }),
    ).toBe(false);
  });

  it('turns access-denied and rejected-credential errors into BootstrapPermissionError', async () => {
    for (const name of ['AccessDeniedException', 'UnrecognizedClientException']) {
      resetBootstrapCacheForTest();
      const ssm = { send: async () => { throw namedError(name); } };
      await expect(isBootstrapped('1', 'us-east-1', { deps: { ssm: ssm as never } })).rejects.toBeInstanceOf(BootstrapPermissionError);
    }
  });

  it('rethrows unexpected errors', async () => {
    const ssm = { send: async () => { throw namedError('InternalFailure', 'boom'); } };
    await expect(isBootstrapped('1', 'us-east-1', { deps: { ssm: ssm as never } })).rejects.toThrow('boom');
  });
});

