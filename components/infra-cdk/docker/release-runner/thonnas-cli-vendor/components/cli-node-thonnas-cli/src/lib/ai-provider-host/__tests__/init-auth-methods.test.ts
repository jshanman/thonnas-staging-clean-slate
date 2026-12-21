import { describe, expect, it, jest } from '@jest/globals';
import {
  AUTH_METHOD_INPUT_NAME,
  applyAuthMethodToInputSpecs,
  readPreferredAuthMethodId,
  resolveAuthMethod,
  runCliLogin,
  validateAuthMethods,
} from '../init-auth-methods';
import type { AiAuthMethodSpec, AiProviderInputSpec } from '../manifest-types';

const methods: AiAuthMethodSpec[] = [
  {
    id: 'api_key',
    label: 'Provide an API key',
    input: 'api_key',
  },
  {
    id: 'cli_login',
    label: 'Interactive CLI login',
    login_command: ['cursor-agent', 'login'],
  },
];

describe('init-auth-methods', () => {
  it('validates auth_methods shape', () => {
    expect(() => validateAuthMethods(methods)).not.toThrow();
    expect(() =>
      validateAuthMethods([{ id: 'x', label: 'X' }]),
    ).toThrow(/input and\/or login_command/);
  });

  it('resolves preferred auth_method id without prompting', async () => {
    const promptSelect = jest.fn(async () => 'api_key');
    const selected = await resolveAuthMethod({
      methods,
      preferredId: 'cli_login',
      promptSelect,
    });
    expect(selected.id).toBe('cli_login');
    expect(promptSelect).not.toHaveBeenCalled();
  });

  it('requires auth_method under --ni when multiple methods exist', async () => {
    await expect(
      resolveAuthMethod({ methods, ni: true }),
    ).rejects.toThrow(/auth_method is required under --ni/);
  });

  it('prompts interactively when no preferred id', async () => {
    const selected = await resolveAuthMethod({
      methods,
      promptSelect: async () => 'api_key',
    });
    expect(selected.id).toBe('api_key');
  });

  it('reads preferred id from --input then env', () => {
    expect(
      readPreferredAuthMethodId({ [AUTH_METHOD_INPUT_NAME]: 'cli_login' }, {}),
    ).toBe('cli_login');
    expect(
      readPreferredAuthMethodId({}, { THONNAS_AI_AUTH_METHOD: 'api_key' }),
    ).toBe('api_key');
  });

  it('forces selected input required and drops other method inputs', () => {
    const inputs: AiProviderInputSpec[] = [
      {
        name: 'api_key',
        secret: true,
        required: false,
        prompt: 'Key',
      },
      {
        name: 'region',
        secret: false,
        required: false,
        prompt: 'Region',
      },
    ];
    const forKey = applyAuthMethodToInputSpecs(inputs, methods, methods[0]);
    expect(forKey.find((i) => i.name === 'api_key')?.required).toBe(true);
    expect(forKey.some((i) => i.name === 'region')).toBe(true);

    const forLogin = applyAuthMethodToInputSpecs(inputs, methods, methods[1]);
    expect(forLogin.some((i) => i.name === 'api_key')).toBe(false);
    expect(forLogin.some((i) => i.name === 'region')).toBe(true);
  });

  it('runs login_command via spawn seam', async () => {
    const spawn = jest.fn(async () => 0);
    await runCliLogin({
      method: methods[1],
      projectRoot: '/tmp/proj',
      spawn,
    });
    expect(spawn).toHaveBeenCalledWith(
      'cursor-agent',
      ['login'],
      expect.objectContaining({ cwd: '/tmp/proj' }),
    );
  });

  it('fails when login_command exits non-zero', async () => {
    await expect(
      runCliLogin({
        method: methods[1],
        projectRoot: '/tmp/proj',
        spawn: async () => 2,
      }),
    ).rejects.toThrow(/exited with code 2/);
  });
});

